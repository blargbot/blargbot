import Emote from '@blargbot/discord-emote';
import type { DiscordGatewayClient } from '@blargbot/discord-gateway';
import type { DiscordReactionStreamChannel, StreamReactionsItem } from '@blargbot/discord-reaction-stream-amqp';
import { createPushIterable, whenAborted } from '@blargbot/util';

export interface Options {
    readonly gateway: DiscordGatewayClient;
    readonly reactions: DiscordReactionStreamChannel;
    readonly partitionCount: number;
    readonly partitionId: number;
}

export async function init(options: Options): Promise<AsyncDisposable> {
    const { gateway, reactions, partitionCount, partitionId } = options;

    const source = gateway.partition('discord-reaction-stream', ['MESSAGE_REACTION_ADD'], partitionCount);
    await source.assert();
    const handlerMap = new Map<bigint, Set<(value: StreamReactionsItem) => void>>();

    const reactionConsumer = await source.handle(partitionId, ({ d: reaction }) => {
        for (const handler of handlerMap.get(BigInt(reaction.message_id)) ?? [])
            handler(reaction);
    });

    const requestConsumer = await reactions.stream.handle(async function* (filter, signal) {
        const stream = createPushIterable<StreamReactionsItem>();
        const testUser = toFilter(filter.userIds);
        const testEmote = toFilter(filter.reactions?.map(v => v.toApi()));
        function handler(reaction: StreamReactionsItem): void {
            if (!testUser(BigInt(reaction.message_id)))
                return;

            if (testEmote(Emote.from(reaction.emoji).toApi()))
                stream.next(reaction);
        }

        using _aborted = whenAborted(signal, () => stream.return());
        for (const messageId of filter.messageIds)
            handlerMap.getOrInsertComputed(messageId, () => new Set()).add(handler);

        try {
            yield* stream.items;
        } finally {
            for (const messageId of filter.messageIds) {
                const handlers = handlerMap.get(messageId);
                if (handlers?.delete(handler) === true && handlers.size === 0)
                    handlerMap.delete(messageId);
            }
        }
    });

    return {
        async [Symbol.asyncDispose]() {
            await using _0 = reactionConsumer;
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
