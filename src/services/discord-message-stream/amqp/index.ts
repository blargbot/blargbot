import { randomUUID } from 'node:crypto';

import type { AmqpChannel } from '@blargbot/amqp';
import { EmptyMessage, inferReturnType } from '@blargbot/amqp';
import { createPushIterable, whenAborted } from '@blargbot/util';

import { StreamMessagesItem, StreamMessagesRequest } from './types.js';

export type * from './types.js';

export const getDiscordMessageStreamChannel = inferReturnType((channel: AmqpChannel) => {
    const exchangePromise = channel.getExchange('discord-message-stream', 'fanout', { durable: true });
    let exchange: Awaited<typeof exchangePromise> | undefined;

    return {
        async * streamRequests(message: StreamMessagesRequest, options?: { signal?: AbortSignal; }): AsyncGenerator<StreamMessagesItem> {
            const stream = createPushIterable<StreamMessagesItem>();

            using queue = await channel.getQueue(`discord-message-stream.replies.${randomUUID()}`, { autoDelete: true, exclusive: true });
            await using consumer = await queue.consume(async message => {
                await StreamMessagesItem.decodeAsync(message)
                    .then(v => stream.next(v), () => { });
            });
            using _cancelled = whenAborted(options?.signal, () => stream.return());
            using _destroyed = whenAborted(consumer.signal, () => stream.return());

            exchange ??= await exchangePromise;
            await exchange.send('', StreamMessagesRequest.encode(message), { replyTo: queue.name });

            try {
                yield* stream.items;
            } finally {
                await exchange.send('', EmptyMessage.encode(undefined), { replyTo: queue.name });
            }
        },
        async handleStreamRequests(handler: (message: StreamMessagesRequest, signal: AbortSignal) => AsyncIterable<StreamMessagesItem>): Promise<AsyncDisposable> {
            const queue = await channel.getQueue(`discord-message-stream.${randomUUID()}`, { autoDelete: true, exclusive: true });
            exchange ??= await exchangePromise;
            await queue.bind(exchange, '');
            const queueMap = new Map<string, AbortController>();
            const consumer = await queue.consume(async message => {
                if (message.properties.replyTo === undefined)
                    return;

                const queueName = message.properties.replyTo;
                if (message.content.length === 0) {
                    queueMap.get(queueName)?.abort();
                    queueMap.delete(queueName);
                    return;
                }

                const request = await StreamMessagesRequest.decodeAsync(message);
                void (async function () {
                    const controller = new AbortController();
                    queueMap.set(queueName, controller);
                    try {
                        for await (const item of handler(request, controller.signal))
                            await message.reply(await StreamMessagesItem.encodeAsync(item));
                    } catch {
                        // NO-OP
                    }
                })();
            });

            return {
                async [Symbol.asyncDispose]() {
                    try {
                        await consumer[Symbol.asyncDispose]();
                    } finally {
                        for (const controller of queueMap.values())
                            controller.abort();
                        queueMap.clear();
                    }
                }
            };
        }
    };
});
export interface DiscordMessageStreamChannel extends ReturnType<typeof getDiscordMessageStreamChannel> { };
