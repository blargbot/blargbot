import { randomUUID } from 'node:crypto';

import type { AmqpChannel } from '@blargbot/amqp';
import { EmptyMessage, inferReturnType } from '@blargbot/amqp';
import { createPushIterable, whenAborted } from '@blargbot/util';

import { StreamReactionsItem, StreamReactionsRequest } from './types.js';

export type * from './types.js';

export const getDiscordReactionStreamChannel = inferReturnType((channel: AmqpChannel) => {
    const exchangePromise = channel.getExchange('discord-reaction-stream', 'fanout', { durable: true });
    let exchange: Awaited<typeof exchangePromise> | undefined;

    return {
        async * streamRequests(message: StreamReactionsRequest, options?: { signal?: AbortSignal; }): AsyncGenerator<StreamReactionsItem> {
            const stream = createPushIterable<StreamReactionsItem>();

            using queue = await channel.getQueue(`discord-reaction-stream.replies.${randomUUID()}`, { autoDelete: true, exclusive: true });
            await using consumer = await queue.consume(async message => {
                await StreamReactionsItem.decodeAsync(message)
                    .then(v => stream.next(v), () => { });
            });
            using _cancelled = whenAborted(options?.signal, () => stream.return());
            using _destroyed = whenAborted(consumer.signal, () => stream.return());

            exchange ??= await exchangePromise;
            await exchange.send('', StreamReactionsRequest.encode(message), { replyTo: queue.name });

            try {
                yield* stream.items;
            } finally {
                await exchange.send('', EmptyMessage.encode(undefined), { replyTo: queue.name });
            }
        },
        async handleStreamRequests(handler: (message: StreamReactionsRequest, signal: AbortSignal) => AsyncIterable<StreamReactionsItem>): Promise<AsyncDisposable> {
            const queue = await channel.getQueue(`discord-reaction-stream.${randomUUID()}`, { autoDelete: true, exclusive: true });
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

                const request = await StreamReactionsRequest.decodeAsync(message);
                void (async function () {
                    const controller = new AbortController();
                    queueMap.set(queueName, controller);
                    try {
                        for await (const item of handler(request, controller.signal))
                            await message.reply(await StreamReactionsItem.encodeAsync(item));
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
export interface DiscordReactionStreamChannel extends ReturnType<typeof getDiscordReactionStreamChannel> { };
