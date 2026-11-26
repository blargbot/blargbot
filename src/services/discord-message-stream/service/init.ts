import type { DiscordGateway } from '@blargbot/discord-gateway';
import type { DiscordMessageStreamChannel, StreamMessagesItem } from '@blargbot/discord-message-stream-amqp';
import { createPushIterable, whenAborted } from '@blargbot/util';

export interface Options {
    readonly gateway: DiscordGateway;
    readonly messages: DiscordMessageStreamChannel;
    readonly partitionCount: number;
    readonly partitionId: number;
}

export async function init(options: Options): Promise<AsyncDisposable> {
    const { gateway, messages, partitionCount, partitionId } = options;

    const source = await gateway.getCategory('discord-message-stream', ['MESSAGE_CREATE'], partitionCount);
    const handlerMap = new Map<bigint, Set<(value: StreamMessagesItem) => void>>();

    const messageConsumer = await source.subscribe(partitionId, dispatch => {
        const message = dispatch.d as StreamMessagesItem;
        for (const handler of handlerMap.get(BigInt(message.channel_id)) ?? [])
            handler(message);
    });

    const requestConsumer = await messages.handleStreamRequests(async function* (filter, signal) {
        const stream = createPushIterable<StreamMessagesItem>();
        const testAuthor = toFilter(filter.authorIds);
        function handler(message: StreamMessagesItem): void {
            if (testAuthor(BigInt(message.author.id)))
                stream.next(message);
        }

        using _aborted = whenAborted(signal, () => stream.return());
        for (const channelId of filter.channelIds)
            handlerMap.getOrInsertComputed(channelId, () => new Set()).add(handler);

        try {
            yield* stream.items;
        } finally {
            for (const channelId of filter.channelIds) {
                const handlers = handlerMap.get(channelId);
                if (handlers?.delete(handler) === true && handlers.size === 0)
                    handlerMap.delete(channelId);
            }
        }
    });

    return {
        async [Symbol.asyncDispose]() {
            await using _0 = messageConsumer;
            await using _1 = requestConsumer;
        }
    };
}

function toFilter<T>(values: Iterable<T> | undefined): (value: T) => boolean {
    const set = new Set(values);
    switch (set.size) {
        case 0:
            return () => true;
        case 1: {
            const value = set.values().next().value!;
            return v => v === value;
        }
        default:
            return v => set.has(v);
    }
}
