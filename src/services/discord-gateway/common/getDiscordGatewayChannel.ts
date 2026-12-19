import { createHash, randomUUIDv7 } from 'node:crypto';

import type { AmqpConnection, AmqpConsumer, AmqpConsumerOptions, AmqpHandlerResult, AmqpPartition, AmqpPartitionConsumerOptions } from '@blargbot/amqp';
import { AmqpNotificationMethod } from '@blargbot/amqp';
import { Codec } from '@blargbot/codec';
import { disposable } from '@blargbot/util';
import type { DiscordInteraction, DiscordMessage, DiscordMessageCreateExtra, DiscordMessageReactionAdd, MessageComponentTypes } from '@discordeno/types';
import { InteractionTypes } from '@discordeno/types';

import type { GatewayDispatchType } from './types.js';
import { GatewayDispatch } from './types.js';

const discordMessageCodec = Codec.unknown()
    .refine((v): v is DiscordMessage & DiscordMessageCreateExtra => typeof v === 'object');
const discordInteractionCodec = Codec.unknown()
    .refine((v): v is DiscordInteraction => typeof v === 'object');
const discordReactionCodec = Codec.unknown()
    .refine((v): v is DiscordMessageReactionAdd => typeof v === 'object');

export interface DiscordMessageFilter {
    guildId?: Array<bigint | null>;
    channelId?: bigint[];
    userId?: bigint[];
}
export interface DiscordReactionFilter {
    guildId?: Array<bigint | null>;
    channelId?: bigint[];
    messageId?: bigint[];
    userId?: bigint[];
    reaction?: Array<{ name: string; id: bigint; }>;
}
export interface DiscordInteractionFilterBase {
    guildId?: Array<bigint | null>;
    channelId?: Array<bigint | null>;
    messageId?: Array<bigint | null>;
    userId?: Array<bigint | null>;
}
export interface DiscordPingInteractionFilter extends DiscordInteractionFilterBase {
    type: InteractionTypes.Ping;
}
export interface DiscordCommandInteractionFilter extends DiscordInteractionFilterBase {
    type: InteractionTypes.ApplicationCommand;
    commandId?: bigint[];
}
export interface DiscordComponentInteractionFilter extends DiscordInteractionFilterBase {
    type: InteractionTypes.MessageComponent;
    customId?: Array<string | null>;
    componentType?: MessageComponentTypes[];
}
export interface DiscordAutocompleteInteractionFilter extends DiscordInteractionFilterBase {
    type: InteractionTypes.ApplicationCommandAutocomplete;
    commandId?: bigint[];
}
export interface DiscordModalInteractionFilter extends DiscordInteractionFilterBase {
    type: InteractionTypes.ModalSubmit;
    customId?: Array<string | null>;
}
export interface DiscordUnknownInteractionFilter extends DiscordInteractionFilterBase {
    type: number;
}
type KnownDiscordInteractionFilter =
    | DiscordPingInteractionFilter
    | DiscordCommandInteractionFilter
    | DiscordComponentInteractionFilter
    | DiscordAutocompleteInteractionFilter
    | DiscordModalInteractionFilter
export type DiscordInteractionFilter =
    | KnownDiscordInteractionFilter
    | DiscordUnknownInteractionFilter

export interface DiscordGatewayChannel extends AsyncDisposable {
    readonly dispatch: AmqpNotificationMethod<GatewayDispatch, [], [events: string[] | 'all']>;
    readonly emitMessage: AmqpNotificationMethod<DiscordMessage & DiscordMessageCreateExtra, [], [filters: DiscordMessageFilter[]]>;
    readonly emitReaction: AmqpNotificationMethod<DiscordMessageReactionAdd, [], [filters: DiscordReactionFilter[]]>;
    readonly emitInteraction: AmqpNotificationMethod<DiscordInteraction, [], [filters: DiscordInteractionFilter[]]>;
    dispatchPartition(name: string, partitionCount: number, events: string[] | 'all'): GatewayDispatchPartition;
};
export function getDiscordGatewayChannel(amqp: AmqpConnection): DiscordGatewayChannel {
    const stack = new AsyncDisposableStack();
    const dispatch = stack.use(new AmqpNotificationMethod(amqp, {
        codec: GatewayDispatch,
        publisher: {
            exchanges: [
                topology.entry,
                topology.deduped
            ],
            exchangeBindings: [
                { source: topology.entry.exchange, destination: topology.deduped.exchange }
            ]
        },
        envelope: (m) => ({
            exchange: topology.entry.exchange,
            routingKey: m.t,
            headers: {
                ['x-deduplication-header']: createHash('sha1')
                    .update(GatewayDispatch.encode({ ...m, s: 0, shardId: 0, totalShards: 0 }))
                    .digest('hex'),
                ['x-partition-key']: computePartition(m),
                ['timestamp']: Date.now()
            }
        }),
        consumer: (events: string[] | 'all') => ({
            exchanges: [events === 'all' ? topology.entry : topology.deduped],
            queueOptions: topology.ephemeral,
            queueBindings: events === 'all'
                ? [{ exchange: topology.entry.exchange }]
                : events.map(e => ({ exchange: topology.deduped.exchange, routingKey: e }))
        })
    }));
    const emitMessage = stack.use(new AmqpNotificationMethod(amqp, {
        codec: discordMessageCodec,
        publisher: {
            exchanges: [{ exchange: 'discord-message', type: 'topic', durable: true }]
        },
        envelope: (m) => ({
            exchange: 'discord-message',
            routingKey: k`${m.guild_id}.${m.channel_id}.${m.author.id}`
        }),
        consumer: (filters: DiscordMessageFilter[]) => ({
            exchanges: [{ exchange: 'discord-message', type: 'topic' }],
            queueOptions: { autoDelete: true, exclusive: true },
            queueBindings: filters.flatMap(filter => spread(filter))
                .map(x => ({
                    exchange: 'discord-message',
                    routingKey: f`${x.guildId}.${x.channelId}.${x.userId}`
                }))
        })
    }));
    const emitReaction = stack.use(new AmqpNotificationMethod(amqp, {
        codec: discordReactionCodec,
        publisher: {
            exchanges: [{ exchange: 'discord-reaction', type: 'topic', durable: true }]
        },
        envelope: (m) => ({
            exchange: 'discord-reaction',
            routingKey: k`${m.guild_id}.${m.channel_id}.${m.message_id}.${m.user_id}.${emote(m.emoji)}`
        }),
        consumer: (filters: DiscordReactionFilter[]) => ({
            exchanges: [{ exchange: 'discord-message', type: 'topic' }],
            queueOptions: { autoDelete: true, exclusive: true },
            queueBindings: filters.flatMap(filter => spread(filter))
                .map(x => ({
                    exchange: 'discord-reaction',
                    routingKey: f`${x.guildId}.${x.channelId}.${x.messageId}.${x.userId}.${emote(x.reaction)}`
                }))
        })
    }));
    const emitInteraction = stack.use(new AmqpNotificationMethod(amqp, {
        codec: discordInteractionCodec,
        publisher: {
            exchanges: [{ exchange: 'discord-interaction', type: 'topic', durable: true }]
        },
        envelope: (m) => {
            const b = { exchange: 'discord-interaction' };
            switch (m.type) {
                case InteractionTypes.Ping:
                    return { ...b, routingKey: k`${m.guild_id}.${m.channel.id}.${m.message?.id}.${m.user?.id}.${m.type}` };
                case InteractionTypes.ApplicationCommand:
                    return { ...b, routingKey: k`${m.guild_id}.${m.channel.id}.${m.message?.id}.${m.user?.id}.${m.type}.${m.data?.id}` };
                case InteractionTypes.MessageComponent:
                    return { ...b, routingKey: k`${m.guild_id}.${m.channel.id}.${m.message?.id}.${m.user?.id}.${m.type}.${m.data?.custom_id}.${m.data?.component_type}` };
                case InteractionTypes.ApplicationCommandAutocomplete:
                    return { ...b, routingKey: k`${m.guild_id}.${m.channel.id}.${m.message?.id}.${m.user?.id}.${m.type}.${m.data?.id}` };
                case InteractionTypes.ModalSubmit:
                    return { ...b, routingKey: k`${m.guild_id}.${m.channel.id}.${m.message?.id}.${m.user?.id}.${m.type}.${m.data?.custom_id}` };
                default:
                    return { ...b, routingKey: k`${m.guild_id}.${m.channel.id}.${m.message?.id}.${m.user?.id}.${m.type}` };
            }
        },
        consumer: (filters: DiscordInteractionFilter[]) => ({
            exchanges: [{ exchange: 'discord-message', type: 'topic' }],
            queueOptions: { autoDelete: true, exclusive: true },
            queueBindings: filters.flatMap(filter => {
                const t: KnownDiscordInteractionFilter = filter;
                switch (t.type) {
                    case InteractionTypes.Ping:
                        return spread(t).map(x => f`${x.guildId}.${x.channelId}.${x.messageId}.${x.userId}.${x.type}`);
                    case InteractionTypes.ApplicationCommand:
                        return spread(t).map(x => f`${x.guildId}.${x.channelId}.${x.messageId}.${x.userId}.${x.type}.${x.commandId}`);
                    case InteractionTypes.MessageComponent:
                        return spread(t).map(x => f`${x.guildId}.${x.channelId}.${x.messageId}.${x.userId}.${x.type}.${c(x.customId)}.${x.componentType}`);
                    case InteractionTypes.ApplicationCommandAutocomplete:
                        return spread(t).map(x => f`${x.guildId}.${x.channelId}.${x.messageId}.${x.userId}.${x.type}.${x.commandId}`);
                    case InteractionTypes.ModalSubmit:
                        return spread(t).map(x => f`${x.guildId}.${x.channelId}.${x.messageId}.${x.userId}.${x.type}.${c(x.customId)}`);
                    default:
                        return spread(filter).map(x => f`${x.guildId}.${x.channelId}.${x.messageId}.${x.userId}.${x.type}`);
                }
            }).map(x => ({ exchange: 'discord-interaction', routingKey: x }))
        })
    }));

    const track = stack.use(disposable.asyncTracker());
    return {
        dispatch,
        emitInteraction,
        emitMessage,
        emitReaction,
        dispatchPartition(name, partitionCount, events) {
            const exchange = `discord-gateway-events.partition(${name}, ${partitionCount})`;
            return track(new GatewayDispatchPartition(
                amqp.createPartition({
                    exchange: {
                        exchange,
                        arguments: { 'hash-header': 'x-partition-key' },
                        durable: true
                    },
                    queues: Array.from({ length: partitionCount }, (_, i) => ({
                        queue: `discord-gateway-events.partition(${name}, ${partitionCount})[${i}]`,
                        durable: true
                    })),
                    exchanges: events === 'all' ? [topology.entry] : [topology.deduped],
                    exchangeBindings: events === 'all'
                        ? [{ source: topology.entry.exchange, destination: exchange }]
                        : events.map(e => ({ source: topology.deduped.exchange, destination: exchange, routingKey: e }))
                })
            ));
        },
        async [Symbol.asyncDispose]() {
            await stack.disposeAsync();
        }
    };
}

type Permute<T extends { [P in keyof T]?: unknown }> = Array<{ [P in keyof T]: T[P] extends undefined | ReadonlyArray<infer E> ? E | undefined : T[P] }>;
function spread<T extends { [P in keyof T]?: unknown }>(source: T): Permute<T> {
    let result = [{ ...source }];
    for (const [key, value] of Object.entries(source)) {
        if (Array.isArray(value))
            result = result.flatMap(x => value.map(v => ({ ...x, [key]: v })));
    }
    return result as Permute<T>;
}

function f<Args extends ReadonlyArray<number | string | boolean | bigint | null | undefined>>(template: TemplateStringsArray, ...args: Args): string {
    const result = new Array<number | string | boolean | bigint>(args.length * 2 + 1);
    for (let i = 0; i < args.length; i++) {
        result[i * 2] = template[i];
        const v = args[i];
        switch (v) {
            case null:
                result[i * 2 + 1] = '-';
                break;
            case undefined:
                result[i * 2 + 1] = '*';
                break;
            default:
                result[i * 2 + 1] = v;
                break;
        }
    }
    result[result.length - 1] = template.at(-1)!;
    return result.join('.');
}
function k<Args extends ReadonlyArray<number | string | boolean | bigint | null | undefined>>(template: TemplateStringsArray, ...args: Args): string {
    const result = new Array<number | string | boolean | bigint>(args.length * 2 + 1);
    for (let i = 0; i < args.length; i++) {
        result[i * 2] = template[i];
        const v = args[i];
        switch (v) {
            case null:
            case undefined:
                result[i * 2 + 1] = '-';
                break;
            default:
                result[i * 2 + 1] = v;
                break;
        }
    }
    result[result.length - 1] = template.at(-1)!;
    return result.join('.');
}

function emote(emoji: { name?: string | null; id?: bigint | string | null; } | undefined): string {
    if (emoji === undefined)
        return '*';
    if (emoji.id === null || emoji.id === undefined)
        return emoji.name ?? '';
    return `${emoji.id}:${emoji.name ?? ''}`;
}

function c(value: string | undefined | null): string {
    if (value === null)
        return '-';
    if (value === undefined)
        return '*';
    const encoded = `e${value.replace(/[.$*#]/g, char => {
        switch (char) {
            case '.': return '$d';
            case '*': return '$s';
            case '#': return '$h';
            default: return `$${char}`;
        }
    })}`;
    if (Buffer.byteLength(encoded, 'utf8') < 101) // 100 characters of 1 byte utf8 + 'e' prefix
        return encoded;

    return `h${createHash('sha512').update(value, 'utf8').digest('base64url')}`;
}

type ExchangeOptions = NonNullable<AmqpConsumerOptions['exchanges']>[number]
const topology = {
    entry: {
        exchange: 'discord-gateway-events',
        type: 'x-message-deduplication',
        durable: true,
        arguments: {
            'x-cache-size': 1000,
            'x-cache-ttl': 1000
        }
    } satisfies ExchangeOptions,
    deduped: {
        exchange: 'discord-gateway-events-deduped',
        type: 'direct',
        durable: true
    } satisfies ExchangeOptions,
    queue: () => `discord-gateway-events.consumer(${randomUUIDv7()})`,
    ephemeral: { autoDelete: true, exclusive: true } satisfies AmqpConsumerOptions['queueOptions']
};

export type { IGatewayDispatchPartition as GatewayDispatchPartition };
interface IGatewayDispatchPartition<Message> extends AsyncDisposable {
    assert(): Promise<void>;
    destroy(): Promise<void>;
    consume(partitionId: number, handler: (message: Message) => Awaitable<void | AmqpHandlerResult>, options?: AmqpPartitionConsumerOptions): AmqpConsumer;
}

class GatewayDispatchPartition implements IGatewayDispatchPartition<GatewayDispatch> {
    readonly #partition: AmqpPartition;

    public constructor(partition: AmqpPartition) {
        this.#partition = partition;
    }

    public async assert(): Promise<void> {
        await this.#partition.assert();
    }

    public async destroy(): Promise<void> {
        await this.#partition.destroy();
    }

    public consume(partitionId: number, handler: (message: GatewayDispatch) => Awaitable<void | AmqpHandlerResult>, options?: AmqpPartitionConsumerOptions): AmqpConsumer {
        return this.#partition.consume(partitionId, message => {
            return handler(GatewayDispatch.decode(message.rawBody));
        }, options);
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        await this.#partition[Symbol.asyncDispose]();
    }
}

function computePartition(message: GatewayDispatch): string {
    const t = message.t;
    if (Object.hasOwn(handlers, t))
        return handlers[t](message as never);
    return partitionAs.none(message);
}

function partition(entityType: string): (message: GatewayDispatch<GatewayDispatchType>) => string;
function partition(entityType: undefined): (message: GatewayDispatch) => string;
function partition(entityType: string | undefined) {
    return function partition(message: GatewayDispatch): string {
        if ('guild_id' in message.d && typeof message.d.guild_id === 'string')
            return `guild.${message.d.guild_id}`;
        if ('channel_id' in message.d && typeof message.d.channel_id === 'string')
            return `channel.${message.d.channel_id}`;
        if ('user_id' in message.d && typeof message.d.user_id === 'string')
            return `user.${message.d.user_id}`;
        if (entityType !== undefined && 'id' in message.d && typeof message.d.id === 'string')
            return `${entityType}.${message.d.id}`;
        return `unknown.${randomUUIDv7()}`;
    };
}

const partitionAs = {
    user: partition('user'),
    command: partition('command'),
    guild: partition('guild'),
    message: partition('message'),
    audit: partition('audit'),
    stage: partition('stage'),
    channel: partition('channel'),
    automod: partition('automod'),
    subscription: partition('subscription'),
    entitlement: partition('entitlement'),
    interaction: partition('interaction'),
    integration: partition('integration'),
    event: partition('event'),
    none: partition(undefined)
};

const handlers: { [P in GatewayDispatchType]: (message: GatewayDispatch<P>) => string } = {
    READY: partition(undefined),
    RESUMED: partition(undefined),
    RATE_LIMITED: partition(undefined),
    APPLICATION_COMMAND_PERMISSIONS_UPDATE: partitionAs.command,
    AUTO_MODERATION_RULE_CREATE: partitionAs.automod,
    AUTO_MODERATION_RULE_UPDATE: partitionAs.automod,
    AUTO_MODERATION_RULE_DELETE: partitionAs.automod,
    AUTO_MODERATION_ACTION_EXECUTION: partitionAs.none,
    CHANNEL_CREATE: partitionAs.channel,
    CHANNEL_UPDATE: partitionAs.channel,
    CHANNEL_DELETE: partitionAs.channel,
    CHANNEL_PINS_UPDATE: partitionAs.none,
    CHANNEL_INFO: partitionAs.none,
    VOICE_CHANNEL_STATUS_UPDATE: partitionAs.channel,
    VOICE_CHANNEL_START_TIME_UPDATE: partitionAs.channel,
    THREAD_CREATE: partitionAs.channel,
    THREAD_UPDATE: partitionAs.channel,
    THREAD_DELETE: partitionAs.channel,
    THREAD_LIST_SYNC: partitionAs.none,
    THREAD_MEMBER_UPDATE: partitionAs.channel,
    THREAD_MEMBERS_UPDATE: partitionAs.channel,
    GUILD_AUDIT_LOG_ENTRY_CREATE: partitionAs.audit,
    GUILD_CREATE: partitionAs.guild,
    GUILD_UPDATE: partitionAs.guild,
    GUILD_DELETE: partitionAs.guild,
    GUILD_BAN_ADD: partitionAs.none,
    GUILD_BAN_REMOVE: partitionAs.none,
    GUILD_EMOJIS_UPDATE: partitionAs.none,
    GUILD_STICKERS_UPDATE: partitionAs.none,
    GUILD_INTEGRATIONS_UPDATE: partitionAs.none,
    GUILD_MEMBER_ADD: partitionAs.none,
    GUILD_MEMBER_REMOVE: partitionAs.none,
    GUILD_MEMBER_UPDATE: partitionAs.none,
    GUILD_MEMBERS_CHUNK: partitionAs.none,
    GUILD_ROLE_CREATE: partitionAs.none,
    GUILD_ROLE_UPDATE: partitionAs.none,
    GUILD_ROLE_DELETE: partitionAs.none,
    GUILD_SCHEDULED_EVENT_CREATE: partitionAs.event,
    GUILD_SCHEDULED_EVENT_UPDATE: partitionAs.event,
    GUILD_SCHEDULED_EVENT_DELETE: partitionAs.event,
    GUILD_SCHEDULED_EVENT_USER_ADD: partitionAs.none,
    GUILD_SCHEDULED_EVENT_USER_REMOVE: partitionAs.none,
    SOUNDBOARD_SOUNDS: partitionAs.none,
    GUILD_SOUNDBOARD_SOUND_CREATE: partitionAs.none,
    GUILD_SOUNDBOARD_SOUND_UPDATE: partitionAs.none,
    GUILD_SOUNDBOARD_SOUND_DELETE: partitionAs.none,
    GUILD_SOUNDBOARD_SOUNDS_UPDATE: partitionAs.none,
    INTEGRATION_CREATE: partitionAs.integration,
    INTEGRATION_UPDATE: partitionAs.integration,
    INTEGRATION_DELETE: partitionAs.integration,
    INTERACTION_CREATE: partitionAs.interaction,
    INVITE_CREATE: partitionAs.none,
    INVITE_DELETE: partitionAs.none,
    MESSAGE_CREATE: partitionAs.message,
    MESSAGE_UPDATE: partitionAs.message,
    MESSAGE_DELETE: partitionAs.message,
    MESSAGE_DELETE_BULK: partitionAs.none,
    MESSAGE_REACTION_ADD: partitionAs.none,
    MESSAGE_REACTION_REMOVE: partitionAs.none,
    MESSAGE_REACTION_REMOVE_ALL: partitionAs.none,
    MESSAGE_REACTION_REMOVE_EMOJI: partitionAs.none,
    PRESENCE_UPDATE: partitionAs.none,
    STAGE_INSTANCE_CREATE: partitionAs.stage,
    STAGE_INSTANCE_UPDATE: partitionAs.stage,
    STAGE_INSTANCE_DELETE: partitionAs.stage,
    TYPING_START: partitionAs.none,
    USER_UPDATE: partitionAs.user,
    VOICE_CHANNEL_EFFECT_SEND: partitionAs.none,
    VOICE_STATE_UPDATE: partitionAs.none,
    VOICE_SERVER_UPDATE: partitionAs.none,
    ENTITLEMENT_CREATE: partitionAs.entitlement,
    ENTITLEMENT_UPDATE: partitionAs.entitlement,
    ENTITLEMENT_DELETE: partitionAs.entitlement,
    SUBSCRIPTION_CREATE: partitionAs.subscription,
    SUBSCRIPTION_UPDATE: partitionAs.subscription,
    SUBSCRIPTION_DELETE: partitionAs.subscription,
    MESSAGE_POLL_VOTE_ADD: partitionAs.none,
    MESSAGE_POLL_VOTE_REMOVE: partitionAs.none,
    WEBHOOKS_UPDATE: partitionAs.none
};
