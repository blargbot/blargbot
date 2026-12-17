import { randomUUIDv7 } from 'node:crypto';

import type { AmqpConnection, AmqpConsumer, AmqpConsumerOptions, AmqpPublisher } from '@blargbot/amqp';
import type { ObjectCodec } from '@blargbot/codec';
import { Codec } from '@blargbot/codec';
import type { ChannelSettings, GuildStore, StoredGuildEventLogType, StoredGuildSettings } from '@blargbot/domain';
import { disposable } from '@blargbot/util';

const topology = {
    ephemeral: { autoDelete: true, exclusive: true } satisfies AmqpConsumerOptions['queueOptions'],
    exchange: { exchange: 'guild-setting-changed', type: 'topic', durable: true } satisfies NonNullable<AmqpConsumerOptions['exchanges']>[number],
    queue: () => `guild-setting-changed.consumer(${randomUUIDv7()})`,
    guildKey({ guildId, key }: { guildId: bigint | undefined; key: keyof StoredGuildSettings | undefined; }) {
        return `guild.${guildId ?? '*'}.${key ?? '*'}`;
    },
    channelKey({ guildId, channelId, key }: { guildId: bigint | undefined; channelId: bigint | undefined; key: keyof ChannelSettings | undefined; }) {
        return `channel.${guildId ?? '*'}.${channelId ?? '*'}.${key ?? '*'}`;
    },
    eventKey({ guildId, event }: { guildId: bigint | undefined; event: StoredGuildEventLogType | 'ignores' | undefined; }) {
        if (event === undefined)
            return `events.${guildId ?? '*'}.#`;
        if (event === 'role:')
            return `events.${guildId ?? '*'}.role.*`;
        if (event.startsWith('role:'))
            return `events.${guildId ?? '*'}.role.${event.slice(5)}`;
        return `events.${guildId ?? '*'}.${event}`;
    }
};

export class GuildSettingsClient implements AsyncDisposable {
    readonly #amqp: AmqpConnection;
    readonly #store: GuildStore;
    readonly #publisher: AmqpPublisher;
    readonly #track = disposable.asyncTracker();

    public constructor(store: GuildStore, amqp: AmqpConnection) {
        this.#amqp = amqp;
        this.#publisher = amqp.createPublisher({
            exchanges: [topology.exchange]
        });
        this.#store = store;
    }

    public watch<const Key extends keyof StoredGuildSettings>(
        filter: {
            guildIds?: bigint[];
            keys?: Key[];
        },
        handler: (message: [Key] extends [never] ? GuildChange : Extract<GuildChange, { key: Key; }>) => Awaitable<void>
    ): AmqpConsumer;
    public watch(
        filter: {
            guildIds?: bigint[];
            keys?: Array<keyof StoredGuildSettings>;
        },
        handler: (message: GuildChange) => Awaitable<void>
    ): AmqpConsumer {
        const { guildIds = [undefined], keys = [undefined] } = filter;
        const queue = topology.queue();
        return this.#track(this.#amqp.createConsumer({
            queue,
            queueOptions: topology.ephemeral,
            exchanges: [topology.exchange],
            noAck: true,
            queueBindings: guildIds.flatMap(guildId => keys.map(key => ({ guildId, key })))
                .map(x => ({
                    queue,
                    exchange: topology.exchange.exchange,
                    routingKey: topology.guildKey(x)
                }))
        }, async (msg) => await handler(guildChange.decode(msg.rawBody))));
    }

    public async get<const Key extends keyof StoredGuildSettings>(guildId: bigint, key: Key): Promise<StoredGuildSettings[Key]> {
        return await this.#store.getSetting(guildId.toString(), key);
    }

    public async set<const Key extends keyof StoredGuildSettings>(guildId: bigint, key: Key, value: StoredGuildSettings[Key]): Promise<void> {
        await this.#store.setSetting(guildId.toString(), key, value);
        await this.#publisher.send(
            guildChange.encode({ key, value: value as never, guildId }),
            {
                exchange: topology.exchange.exchange,
                routingKey: topology.guildKey({ guildId, key })
            }
        );
    }

    public watchChannel<const Key extends keyof ChannelSettings>(
        filter: {
            guildIds?: bigint[];
            channelIds?: bigint[];
            keys?: Key[];
        },
        handler: (message: [Key] extends [never] ? ChannelChange : Extract<ChannelChange, { key: Key; }>) => Awaitable<void>
    ): AsyncDisposable
    public watchChannel(
        filter: {
            guildIds?: bigint[];
            channelIds?: bigint[];
            keys?: Array<keyof ChannelSettings>;
        },
        handler: (message: ChannelChange) => Awaitable<void>
    ): AsyncDisposable {
        const { guildIds = [undefined], channelIds = [undefined], keys = [undefined] } = filter;
        const queue = topology.queue();
        return this.#track(this.#amqp.createConsumer({
            queue,
            queueOptions: topology.ephemeral,
            exchanges: [topology.exchange],
            noAck: true,
            queueBindings: guildIds.flatMap(guildId => channelIds.flatMap(channelId => keys.map(key => ({ guildId, channelId, key }))))
                .map(x => ({
                    queue,
                    exchange: topology.exchange.exchange,
                    routingKey: topology.channelKey(x)
                }))
        }, async (msg) => await handler(channelChange.decode(msg.rawBody))));
    }

    public async getChannel<const Key extends keyof ChannelSettings>(guildId: bigint, channelId: bigint, key: Key): Promise<ChannelSettings[Key]> {
        return await this.#store.getChannelSetting(guildId.toString(), channelId.toString(), key);
    }

    public async setChannel<const Key extends keyof ChannelSettings>(guildId: bigint, channelId: bigint, key: Key, value: ChannelSettings[Key]): Promise<void> {
        await this.#store.setChannelSetting(guildId.toString(), channelId.toString(), key, value);
        await this.#publisher.send(
            channelChange.encode({ key, value: value as never, guildId, channelId }),
            {
                exchange: topology.exchange.exchange,
                routingKey: topology.channelKey({ channelId, guildId, key })
            }
        );
    }

    public watchEventLog<const Event extends StoredGuildEventLogType | 'ignores'>(
        filter: {
            guildIds?: bigint[];
            keys?: Event[];
        },
        handler: (value: PickEventLogChange<Event>) => Awaitable<void>
    ): AsyncDisposable
    public watchEventLog(
        filter: {
            guildIds?: bigint[];
            keys: Array<StoredGuildEventLogType | 'role:' | 'ignores'>;
        },
        handler: (value: EventLogChange) => Awaitable<void>
    ): AsyncDisposable {
        const { guildIds = [undefined] } = filter;
        const queue = topology.queue();
        return this.#track(this.#amqp.createConsumer({
            queue,
            queueOptions: topology.ephemeral,
            exchanges: [topology.exchange],
            noAck: true,
            queueBindings: guildIds
                .map(guildId => ({
                    queue,
                    exchange: topology.exchange.exchange,
                    routingKey: topology.eventKey({ guildId, event: undefined })
                }))
        }, async (msg) => await handler(eventLogChange.decode(msg.rawBody))));
    }

    public async getEventLog(guildId: bigint): Promise<EventLogConfig> {
        const [config, exempt] = await Promise.all([
            this.#store.getLogChannels(guildId.toString()),
            this.#store.getLogIgnores(guildId.toString())
        ]);

        return {
            ignoreUsers: new Set(exempt.values().map(BigInt)),
            eventChannels: new Map([
                ...Object.entries(config.events)
                    .filter(x => x[1] !== undefined)
                    .map(x => [x[0], BigInt(x[1]!)] as const),
                ...Object.entries(config.roles)
                    .filter(x => x[1] !== undefined)
                    .map(x => [`role:${x[0]}`, BigInt(x[1]!)] as const)
            ])
        };
    }

    public async setEventLog(guildId: bigint, event: EventLogExceptRole, channelId: bigint | null): Promise<void> {
        await this.#store.setLogChannel(guildId.toString(), event, channelId?.toString());
        await this.#publisher.send(
            eventLogChange.encode({
                guildId,
                type: 'general',
                channelId,
                event
            }),
            {
                exchange: topology.exchange.exchange,
                routingKey: topology.eventKey({ guildId, event })
            }
        );
    }

    public async setRoleEventLog(guildId: bigint, roleId: bigint, channelId: bigint | null): Promise<void> {
        await this.#store.setLogChannel(guildId.toString(), `role:${roleId}`, channelId?.toString());
        await this.#publisher.send(
            eventLogChange.encode({
                guildId,
                type: 'role',
                channelId,
                roleId
            }),
            {
                exchange: topology.exchange.exchange,
                routingKey: topology.eventKey({ guildId, event: `role:${roleId}` })
            }
        );
    }

    public async setEventLogIgnores(guildId: bigint, userIds: bigint[], ignore: boolean): Promise<void> {
        await this.#store.setLogIgnores(guildId.toString(), userIds.map(String), ignore);
        await this.#publisher.send(
            eventLogChange.encode({
                guildId,
                type: 'ignores',
                userIds,
                ignore
            }),
            {
                exchange: topology.exchange.exchange,
                routingKey: topology.eventKey({ guildId, event: 'ignores' })
            }
        );
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        await using scope = new AsyncDisposableStack();
        scope.use(this.#publisher);
        scope.use(this.#track);
    }
}

function guildSettingCodec<Value>(value: Codec<Value>): ObjectCodec<{ value: Value | undefined; guildId: bigint; }> {
    return Codec.strictObject({
        guildId: Codec.uint64,
        value: Codec.union([
            value,
            Codec.undefined
        ])
    });
}

type GuildChange = NonNullable<{
    [P in keyof StoredGuildSettings]: {
        key: P;
        guildId: bigint;
        value: StoredGuildSettings[P];
    }
}[keyof StoredGuildSettings]>;
const guildChange = Codec.taggedUnion('key', {
    actonlimitsonly: guildSettingCodec(Codec.boolean),
    adminrole: guildSettingCodec(Codec.string),
    antimention: guildSettingCodec(Codec.number),
    banat: guildSettingCodec(Codec.number),
    banoverride: guildSettingCodec(Codec.string),
    cahnsfw: guildSettingCodec(Codec.boolean),
    deletenotif: guildSettingCodec(Codec.boolean),
    disableeveryone: guildSettingCodec(Codec.boolean),
    disablenoperms: guildSettingCodec(Codec.boolean),
    dmhelp: guildSettingCodec(Codec.boolean),
    farewellchan: guildSettingCodec(Codec.string),
    greetchan: guildSettingCodec(Codec.string),
    kickat: guildSettingCodec(Codec.number),
    kickoverride: guildSettingCodec(Codec.string),
    makelogs: guildSettingCodec(Codec.boolean),
    modlog: guildSettingCodec(Codec.string),
    mutedrole: guildSettingCodec(Codec.string),
    nocleverbot: guildSettingCodec(Codec.boolean),
    prefix: guildSettingCodec(Codec.string.array()),
    social: guildSettingCodec(Codec.boolean),
    staffperms: guildSettingCodec(Codec.string),
    tableflip: guildSettingCodec(Codec.boolean),
    timeoutat: guildSettingCodec(Codec.number),
    timeoutoverride: guildSettingCodec(Codec.string),
    language: guildSettingCodec(Codec.string)
} satisfies { [P in keyof StoredGuildSettings]-?: unknown });

function channelSettingCodec<Value>(value: Codec<Value>): ObjectCodec<{ value: Value | undefined; guildId: bigint; channelId: bigint; }> {
    return Codec.strictObject({
        guildId: Codec.uint64,
        channelId: Codec.uint64,
        value: Codec.union([
            value,
            Codec.undefined
        ])
    });
}

type ChannelChange = NonNullable<{
    [P in keyof ChannelSettings]: {
        key: P;
        guildId: bigint;
        channelId: bigint;
        value: ChannelSettings[P];
    }
}[keyof ChannelSettings]>;
const channelChange = Codec.taggedUnion('key', ({
    blacklisted: channelSettingCodec(Codec.boolean),
    nsfw: channelSettingCodec(Codec.boolean)
} satisfies { [P in keyof ChannelSettings]-?: unknown }));

export interface EventLogConfig {
    readonly ignoreUsers: Set<bigint>;
    readonly eventChannels: Map<StoredGuildEventLogType, bigint>;
}

type EventLogExceptRole = Exclude<StoredGuildEventLogType, `role:${string}`>
const eventLogTypes = Object.keys({
    messagedelete: null,
    messageupdate: null,
    nameupdate: null,
    avatarupdate: null,
    nickupdate: null,
    memberjoin: null,
    memberleave: null,
    memberunban: null,
    memberban: null,
    kick: null,
    membertimeout: null,
    membertimeoutclear: null
} satisfies { [P in EventLogExceptRole]: null });
type EventLogChange = Codec.Infer<typeof eventLogChange>;
const eventLogChange = Codec.taggedUnion('type', [
    Codec.object({
        type: Codec.literal('general'),
        guildId: Codec.uint64,
        event: Codec.enum(eventLogTypes),
        channelId: Codec.uint64.nullable()
    }),
    Codec.object({
        type: Codec.literal('role'),
        guildId: Codec.uint64,
        roleId: Codec.uint64,
        channelId: Codec.uint64.nullable()
    }),
    Codec.object({
        type: Codec.literal('ignores'),
        guildId: Codec.uint64,
        userIds: Codec.uint64.array(),
        ignore: Codec.boolean
    })
]);

type PickEventLogChange<K extends StoredGuildEventLogType | 'ignores'> = Extract<EventLogChange,
    [K] extends [never]
    ? object
    : K extends 'ignores'
    ? { type: 'ignores'; }
    : K extends (`role:${string}` | 'role:')
    ? { type: 'role'; }
    : K extends EventLogExceptRole
    ? { type: 'general'; event: K; }
    : object
>
