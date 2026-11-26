import { randomUUID } from 'node:crypto';

import type { AmqpChannel } from '@blargbot/amqp';
import { EmptyMessage, inferReturnType } from '@blargbot/amqp';
import { createPushIterable, whenAborted } from '@blargbot/util';

import { StreamInteractionsItem, StreamInteractionsRequest } from './types.js';

export type * from './types.js';

export const getDiscordInteractionStreamChannel = inferReturnType((channel: AmqpChannel) => {
    const exchangePromise = channel.getExchange('discord-interaction-stream', 'fanout', { durable: true });
    let exchange: Awaited<typeof exchangePromise> | undefined;

    return {
        async * streamRequests(message: StreamInteractionsRequest, options?: { signal?: AbortSignal; }): AsyncGenerator<StreamInteractionsItem> {
            const stream = createPushIterable<StreamInteractionsItem>();

            using queue = await channel.getQueue(`discord-interaction-stream.replies.${randomUUID()}`, { autoDelete: true, exclusive: true });
            await using consumer = await queue.consume(async message => {
                await StreamInteractionsItem.decodeAsync(message)
                    .then(v => stream.next(v), () => { });
            });
            using _cancelled = whenAborted(options?.signal, () => stream.return());
            using _destroyed = whenAborted(consumer.signal, () => stream.return());

            exchange ??= await exchangePromise;
            await exchange.send('', StreamInteractionsRequest.encode(message), { replyTo: queue.name });

            try {
                yield* stream.items;
            } finally {
                await exchange.send('', EmptyMessage.encode(undefined), { replyTo: queue.name });
            }
        },
        async handleStreamRequests(handler: (message: StreamInteractionsRequest, signal: AbortSignal) => AsyncIterable<StreamInteractionsItem>): Promise<AsyncDisposable> {
            const queue = await channel.getQueue(`discord-interaction-stream.${randomUUID()}`, { autoDelete: true, exclusive: true });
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

                const request = await StreamInteractionsRequest.decodeAsync(message);
                void (async function () {
                    const controller = new AbortController();
                    queueMap.set(queueName, controller);
                    try {
                        for await (const item of handler(request, controller.signal))
                            await message.reply(await StreamInteractionsItem.encodeAsync(item));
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
export interface DiscordInteractionStreamChannel extends ReturnType<typeof getDiscordInteractionStreamChannel> { };
