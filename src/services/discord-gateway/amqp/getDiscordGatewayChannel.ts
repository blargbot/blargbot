import { randomUUIDv7 } from 'node:crypto';

import type { Amqp } from '@blargbot/amqp';
import { combinePipelines, definePipeline } from '@blargbot/amqp';
import type { Codec } from '@blargbot/codec';

import type { GatewayDispatchType } from './types.js';
import { GatewayDispatch } from './types.js';

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function getDiscordGatewayChannel(amqp: Amqp) {
    const channel = amqp.createConfirmChannel();
    const dispatch = definePipeline('discord-gateway-events', GatewayDispatch as Codec<GatewayDispatch<GatewayDispatchType>>)
        .dedupeBy(m => GatewayDispatch.encode({ ...m, s: 0, shardId: 0, totalShards: 0 }))
        .partitionBy(computePartition)
        .keyedBy<GatewayDispatchType>(m => m)
        .build(channel);

    return combinePipelines({
        dispatch
    }, channel);
}
export interface DiscordGatewayChannel extends ReturnType<typeof getDiscordGatewayChannel> { };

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
