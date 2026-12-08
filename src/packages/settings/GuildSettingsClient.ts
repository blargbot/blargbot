import { type Amqp, combinePipelines, definePipeline } from '@blargbot/amqp';
import type { ObjectCodec } from '@blargbot/codec';
import { Codec } from '@blargbot/codec';
import type { ChannelSettings, GuildStore, StoredGuildEventLogType, StoredGuildSettings } from '@blargbot/domain';

export class GuildSettingsClient implements AsyncDisposable {
    readonly #changes: ChangeChannel;
    readonly #store: GuildStore;

    public constructor(store: GuildStore, amqp: Amqp) {
        this.#changes = makeChannel(amqp);
        this.#store = store;
    }

    public async watch<const Key extends keyof StoredGuildSettings>(
        filter: {
            guildIds?: bigint[];
            keys?: Key[];
        },
        handler: (message: Extract<GuildChange, { key: Key; }>) => Awaitable<void>
    ): Promise<AsyncDisposable> {
        const { guildIds = [undefined], keys = [undefined] } = filter;

        return await this.#changes.guild.handle(
            guildIds.flatMap(guildId =>
                keys.map(key => ({ guildId, key }))
            ),
            handler as never
        );
    }

    public async get<const Key extends keyof StoredGuildSettings>(guildId: bigint, key: Key): Promise<StoredGuildSettings[Key]> {
        return await this.#store.getSetting(guildId.toString(), key);
    }

    public async set<const Key extends keyof StoredGuildSettings>(guildId: bigint, key: Key, value: StoredGuildSettings[Key]): Promise<void> {
        await this.#store.setSetting(guildId.toString(), key, value);
        await this.#changes.guild({ key, guildId }, { key, value, guildId });
    }

    public async watchChannel<const Key extends keyof ChannelSettings>(
        filter: {
            guildIds?: bigint[];
            channelIds?: bigint[];
            keys?: Key[];
        },
        handler: (message: Extract<ChannelChange, { key: Key; }>) => Awaitable<void>
    ): Promise<AsyncDisposable> {
        const { guildIds = [undefined], channelIds = [undefined], keys = [undefined] } = filter;

        return await this.#changes.channel.handle(
            guildIds.flatMap(guildId =>
                channelIds.flatMap(channelId =>
                    keys.map(key => ({ guildId, channelId, key }))
                )
            ),
            handler as never
        );
    }

    public async getChannel<const Key extends keyof ChannelSettings>(guildId: bigint, channelId: bigint, key: Key): Promise<ChannelSettings[Key]> {
        return await this.#store.getChannelSetting(guildId.toString(), channelId.toString(), key);
    }

    public async setChannel<const Key extends keyof ChannelSettings>(guildId: bigint, channelId: bigint, key: Key, value: ChannelSettings[Key]): Promise<void> {
        await this.#store.setChannelSetting(guildId.toString(), channelId.toString(), key, value);
        await this.#changes.channel({ key, guildId, channelId }, { key, guildId, channelId, value });
    }

    public async watchEventLog(
        filter: {
            guildIds?: bigint[];
        },
        handler: (value: EventLogChange) => Awaitable<void>
    ): Promise<AsyncDisposable> {
        const { guildIds = [undefined] } = filter;
        return await this.#changes.eventlog.handle(guildIds, handler);
    }

    public async getEventLog(guildId: bigint): Promise<EventLogConfig> {
        const [config, exempt] = await Promise.all([
            this.#store.getLogChannels(guildId.toString()),
            this.#store.getLogIgnores(guildId.toString())
        ]);

        return {
            ignoreUsers: new Set(exempt.values().map(BigInt)),
            eventChannels: new Map(
                Object.entries(config.events)
                    .filter(x => x[1] !== undefined).map(x => [x[0], BigInt(x[1]!)])
            ),
            roleChannels: new Map(
                Object.entries(config.roles)
                    .filter(x => x[1] !== undefined)
                    .map(x => [BigInt(x[0]), BigInt(x[1]!)])
            )
        };
    }

    public async setEventLog(guildId: bigint, event: EventLogExceptRole, channelId: bigint | null): Promise<void> {
        await this.#store.setLogChannel(guildId.toString(), event, channelId?.toString());
        await this.#changes.eventlog(guildId, {
            guildId,
            type: 'general',
            channelId,
            event
        });
    }

    public async setRoleEventLog(guildId: bigint, roleId: bigint, channelId: bigint | null): Promise<void> {
        await this.#store.setLogChannel(guildId.toString(), `role:${roleId}`, channelId?.toString());
        await this.#changes.eventlog(guildId, {
            guildId,
            type: 'role',
            channelId,
            roleId
        });
    }

    public async setEventLogIgnores(guildId: bigint, userIds: bigint[], ignore: boolean): Promise<void> {
        await this.#store.setLogIgnores(guildId.toString(), userIds.map(String), ignore);
        await this.#changes.eventlog(guildId, {
            guildId,
            type: 'ignores',
            userIds,
            ignore
        });
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        await this.#changes[Symbol.asyncDispose]();
    }
}

type ChangeChannel = ReturnType<typeof makeChannel>;
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function makeChannel(amqp: Amqp) {
    const c = amqp.createConfirmChannel();
    const guild = definePipeline('guild-setting-changed', guildChange)
        .filteredBy<{ guildId: bigint; key: keyof StoredGuildSettings; }>(k => [k.guildId?.toString(), k.key])
        .build(c);
    const channel = definePipeline('channel-setting-changed', channelChange)
        .filteredBy<{ guildId: bigint; channelId: bigint; key: keyof ChannelSettings; }>(k => [k.guildId?.toString(), k.channelId?.toString(), k.key])
        .build(c);
    const eventlog = definePipeline('guild-eventlog-changed', eventLogChange)
        .filteredBy<bigint | undefined>(k => [k?.toString()])
        .build(c);

    return combinePipelines({
        guild,
        channel,
        eventlog
    }, c);
}

function guildSettingCodec<const Key, Value>(key: Key, value: Codec<Value>): ObjectCodec<{ key: Key; value: Value | undefined; guildId: bigint; }> {
    return Codec.strictObject({
        key: Codec.literal(key),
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
const guildChange: Codec<{ key: keyof StoredGuildSettings; guildId: bigint; value: unknown; }> = Codec.taggedUnion('key', Object.values({
    actonlimitsonly: guildSettingCodec('actonlimitsonly', Codec.boolean),
    adminrole: guildSettingCodec('adminrole', Codec.string),
    antimention: guildSettingCodec('antimention', Codec.number),
    banat: guildSettingCodec('banat', Codec.number),
    banoverride: guildSettingCodec('banoverride', Codec.string),
    cahnsfw: guildSettingCodec('cahnsfw', Codec.boolean),
    deletenotif: guildSettingCodec('deletenotif', Codec.boolean),
    disableeveryone: guildSettingCodec('disableeveryone', Codec.boolean),
    disablenoperms: guildSettingCodec('disablenoperms', Codec.boolean),
    dmhelp: guildSettingCodec('dmhelp', Codec.boolean),
    farewellchan: guildSettingCodec('farewellchan', Codec.string),
    greetchan: guildSettingCodec('greetchan', Codec.string),
    kickat: guildSettingCodec('kickat', Codec.number),
    kickoverride: guildSettingCodec('kickoverride', Codec.string),
    makelogs: guildSettingCodec('makelogs', Codec.boolean),
    modlog: guildSettingCodec('modlog', Codec.string),
    mutedrole: guildSettingCodec('mutedrole', Codec.string),
    nocleverbot: guildSettingCodec('nocleverbot', Codec.boolean),
    prefix: guildSettingCodec('prefix', Codec.string.array()),
    social: guildSettingCodec('social', Codec.boolean),
    staffperms: guildSettingCodec('staffperms', Codec.string),
    tableflip: guildSettingCodec('tableflip', Codec.boolean),
    timeoutat: guildSettingCodec('timeoutat', Codec.number),
    timeoutoverride: guildSettingCodec('timeoutoverride', Codec.string),
    language: guildSettingCodec('language', Codec.string)
} satisfies { [P in keyof StoredGuildSettings]-?: unknown }));

function channelSettingCodec<const Key, Value>(key: Key, value: Codec<Value>): ObjectCodec<{ key: Key; value: Value | undefined; guildId: bigint; channelId: bigint; }> {
    return Codec.strictObject({
        key: Codec.literal(key),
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
const channelChange: Codec<{ key: keyof ChannelSettings; guildId: bigint; channelId: bigint; value: unknown; }> = Codec.taggedUnion('key', Object.values({
    blacklisted: channelSettingCodec('blacklisted', Codec.boolean),
    nsfw: channelSettingCodec('nsfw', Codec.boolean)
} satisfies { [P in keyof ChannelSettings]-?: unknown }));

export interface EventLogConfig {
    readonly ignoreUsers: Set<bigint>;
    readonly eventChannels: Map<EventLogExceptRole, bigint>;
    readonly roleChannels: Map<bigint, bigint>;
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
