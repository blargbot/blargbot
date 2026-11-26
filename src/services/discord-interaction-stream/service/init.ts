import type { DiscordGateway } from '@blargbot/discord-gateway';
import type { DiscordInteractionStreamChannel, StreamInteractionsItem } from '@blargbot/discord-interaction-stream-amqp';
import { createPushIterable, whenAborted } from '@blargbot/util';

export interface Options {
    readonly gateway: DiscordGateway;
    readonly interactions: DiscordInteractionStreamChannel;
    readonly partitionCount: number;
    readonly partitionId: number;
}

export async function init(options: Options): Promise<AsyncDisposable> {
    const { gateway, interactions, partitionCount, partitionId } = options;

    const source = await gateway.getCategory('discord-interaction-stream', ['MESSAGE_CREATE'], partitionCount);
    const handlerMaps = new Map<StreamInteractionsItem['type'] | typeof anyInteractionType, Set<(message: StreamInteractionsItem) => void>>();
    const anyInteractionType = Symbol();
    const empty = Object.freeze([]);

    const interactionConsumer = await source.subscribe(partitionId, dispatch => {
        const interaction = dispatch.d as StreamInteractionsItem;
        for (const type of [interaction.type, anyInteractionType] as const)
            for (const handler of handlerMaps.get(type) ?? empty)
                handler(interaction);
    });

    const requestConsumer = await interactions.handleStreamRequests(async function* (filter, signal) {
        const testGuild = toFilter(filter.guildIds);
        const testChannel = toFilter(filter.channelIds);
        const testUser = toFilter(filter.userIds);
        const testMessage = toFilter(filter.messageIds);
        const testCommandId = toFilter(filter.commandId);
        const testCustomId = toFilter(filter.customId);
        const testComponentType = toFilter(filter.componentType);
        const testType = toFilter(filter.types);

        const stream = createPushIterable<StreamInteractionsItem>();
        function handler(interaction: StreamInteractionsItem): void {
            if (
                testType(interaction.type)
                && testCustomId(interaction.data?.custom_id)
                && testCommandId(toBigIntMaybe(interaction.data?.id))
                && testComponentType(interaction.data?.component_type)
                && testUser(toBigIntMaybe(interaction.user?.id))
                && testMessage(toBigIntMaybe(interaction.message?.id))
                && testChannel(toBigIntMaybe(interaction.channel.id))
                && testGuild(toBigIntMaybe(interaction.guild_id))
            ) stream.next(interaction);
        }

        using _aborted = whenAborted(signal, () => stream.return());
        const types: Array<StreamInteractionsItem['type'] | typeof anyInteractionType>
            = filter.types === undefined || filter.types.length === 0
                ? [anyInteractionType]
                : [...filter.types];
        if (types.length === 0)
            types.push(anyInteractionType);
        for (const type of types)
            handlerMaps.getOrInsertComputed(type, () => new Set()).add(handler);

        try {
            yield* stream.items;
        } finally {
            for (const type of types)
                handlerMaps.get(type)?.delete(handler);
        }
    });

    return {
        async [Symbol.asyncDispose]() {
            await using _0 = interactionConsumer;
            await using _1 = requestConsumer;
        }
    };
}

function toFilter<T>(values: Iterable<T> | undefined): (value: T | undefined) => boolean {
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

function toBigIntMaybe(value: string | undefined): bigint | undefined {
    return value === undefined ? undefined : BigInt(value);
}
