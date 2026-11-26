import { createHash } from 'node:crypto';

import type { AmqpChannel, AmqpExchange, AmqpQueue } from '@blargbot/amqp';
import { inferReturnType } from '@blargbot/amqp';
import { Iterable } from '@blargbot/util';

import { DiscordGatewayDispatch } from './types.js';

export const getDiscordGatewayChannel = inferReturnType((channel: AmqpChannel) => {
    const dedupePromise = channel.getQueue('discord-gateway-events-dedupe', {
        durable: true,
        arguments: {
            'x-message-deduplication': true,
            'x-cache-size': 1000,
            'x-cache-ttl': 1000
        }
    });
    let dedupe: Awaited<typeof dedupePromise> | undefined;
    const eventsPromise = channel.getExchange('discord-gateway-events', 'topic', { durable: true });
    let events: Awaited<typeof eventsPromise> | undefined;

    return {
        async dedupe(message: DiscordGatewayDispatch, signal?: AbortSignal) {
            const payload = DiscordGatewayDispatch.encode(message);
            const hash = createHash('sha1');
            hash.update(payload.content);
            dedupe ??= await dedupePromise;
            await dedupe.send(payload, {
                signal,
                persistent: true,
                headers: {
                    'x-deduplication-hash': hash.digest('hex')
                }
            });
        },
        async handleDeduped(handler: (message: DiscordGatewayDispatch) => Awaitable<void>) {
            dedupe ??= await dedupePromise;
            return await dedupe.consume(async message => {
                const decoded = await DiscordGatewayDispatch.decodeAsync(message);
                await handler(decoded);
            });
        },
        async assertPartitions(kind: string, bindingPatterns: string[], partitionCount: number) {
            await getPartitionsCore(kind, bindingPatterns, partitionCount, false);
        },
        async deletePartitions(kind: string, partitionCount: number) {
            const { exchange, queues } = await getPartitionsCore(kind, [], partitionCount, true);
            await Promise.all([
                exchange?.delete(),
                ...queues.map(q => q.delete())
            ]);
        },
        async subscribe(kind: string, partitionCount: number, partitionId: number, handler: (message: DiscordGatewayDispatch) => Awaitable<void>) {
            assertPartitionCount(partitionCount);
            assertPartitionId(partitionId, partitionCount);

            const queue = partitionCount === 1
                ? await channel.getQueue(eventsQueueName(kind), { durable: true })
                : await channel.getQueue(eventsQueueName(kind, partitionCount, partitionId), { durable: true });

            const consumer = await queue.consume(async message => {
                const decoded = await DiscordGatewayDispatch.decodeAsync(message);
                await handler(decoded);
            });
            const cancel = consumer[Symbol.asyncDispose];
            consumer[Symbol.asyncDispose] = async () => {
                using _0 = queue;
                await cancel.call(consumer);
            };

            return consumer;
        },
        async publish(message: DiscordGatewayDispatch, routingKey: string, partitionKey: string, signal?: AbortSignal) {
            const payload = DiscordGatewayDispatch.encode(message);
            events ??= await eventsPromise;
            await events.send(routingKey, payload, { signal, persistent: true, headers: { 'partition-key': partitionKey } });
        }
    };

    async function getPartitionsCore(kind: string, bindingPatterns: readonly string[], partitionCount: number, noAssert: boolean): Promise<{ exchange?: AmqpExchange; queues: AmqpQueue[]; }> {
        assertPartitionCount(partitionCount);
        if (bindingPatterns.length === 0)
            bindingPatterns = ['#'];

        if (partitionCount === 1) {
            const queue = await channel.getQueue(eventsQueueName(kind), { durable: true, once: true, noAssert });
            const e = events ??= await eventsPromise;
            await Promise.all(bindingPatterns.map(async p => await queue.bind(e, p)));
            return { queues: [queue] };
        }

        const exchange = channel.getExchange(eventsExchangeName(kind, partitionCount), 'x-modulus-hash', { once: true, noAssert, arguments: { 'hash-header': 'partition-key' } });
        const e = events ??= await eventsPromise;
        const [_, ...queues] = await Promise.all([
            exchange.then(exchange => Promise.all(bindingPatterns.map(async p => await exchange.bind(e, p)))),
            ...Iterable.range(partitionCount)
                .map(async p => {
                    const queue = await channel.getQueue(eventsQueueName(kind, partitionCount, p), { durable: true, once: true, noAssert });
                    await queue.bind(await exchange, '', { once: true });
                    return queue;
                })
        ]);
        return { exchange: await exchange, queues };
    }
});
export interface DiscordGatewayChannel extends Awaited<ReturnType<typeof getDiscordGatewayChannel>> { }

function getPartitionName(partitionCount: number, partitionIndex: number | null): string {
    const digits = Math.floor(Math.log10(partitionCount)) + 1;
    const id = partitionIndex?.toString().padStart(digits, '0') ?? '*'.repeat(digits);
    return `partition(${id}/${partitionCount - 1})`;
}

function assertPartitionCount(value: number): void {
    if (value < 1 || !Number.isInteger(value))
        throw new Error('partitionCount must be a positive integer.');
}
function assertPartitionId(value: number, count: number): void {
    if (value >= count || value < 0 || !Number.isInteger(value))
        throw new Error('partitionId must be an integer in the range [0 <= parititonId < partitionCount].');
}

function eventsQueueName(kind: string, ...args: [] | [partitionCount: number, partitionId: number]): string {
    return args.length === 0
        ? `discord-gateway-events.${kind}`
        : `discord-gateway-events.${kind}.${getPartitionName(...args)}`;
}
function eventsExchangeName(kind: string, partitionCount: number): string {
    return `discord-gateway-events.${kind}.${getPartitionName(partitionCount, null)}`;
}
