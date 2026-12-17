import type { GatewayDispatchData } from '@blargbot/discord-gateway';
import type { IFormatter } from '@blargbot/formatting';
import type { EventLogConfig } from '@blargbot/settings';
import { type AsyncCache, createPushIterable } from '@blargbot/util';
import type { BigString, DiscordMemberWithUser, DiscordUser, GatewayDispatchEventNames } from '@discordeno/types';
import { AuditLogEvents } from '@discordeno/types';
import { defaultAvatarUrl, displayAvatarUrl, memberAvatarUrl } from '@discordeno/utils';
import type { Attributes } from 'sequelize';

import { AuditCache } from './AuditCache.js';
import type { GuildMember } from './db/DataModel.js';
import type { CacheTransaction, DiscordCacheRepository, SetMemberRolesResult, UpsertBulkResult } from './db/DiscordCacheRepository.js';
import type { EmbedUserInfo } from './embeds.js';
import { embeds } from './embeds.js';
import type { DiscordLoggedEvent, MessageLogService } from './eventStream.js';

const auditKey = {
    ban: (guildId: BigString, userId: BigString) => `ban:${guildId}:${userId}`,
    unban: (guildId: BigString, userId: BigString) => `unban:${guildId}:${userId}`,
    left: (guildId: BigString, userId: BigString) => `leave:${guildId}:${userId}`,
    kick: (guildId: BigString, userId: BigString) => `kick:${guildId}:${userId}`,
    addRole: (roleId: BigString, userId: BigString) => `role:${roleId}:add:${userId}`,
    removeRole: (roleId: BigString, userId: BigString) => `role:${roleId}:remove:${userId}`,
    setNick: (guildId: BigString, userId: BigString, old: string | null | undefined, $new: string | null | undefined) => `nick:${guildId}:${userId}:${JSON.stringify({
        old,
        $new
    })}`,
    setAvatar: (guildId: BigString, userId: BigString, old: string | null | undefined, $new: string | null | undefined) => `avatar:${guildId}:${userId}:${JSON.stringify({
        old,
        $new
    })}`,
    setTimeout: (guildId: BigString, userId: BigString, old: Temporal.Instant | null | undefined, $new: Temporal.Instant | null | undefined) => `avatar:${guildId}:${userId}:${JSON.stringify({
        old,
        $new
    })}`
} satisfies Record<string, (...args: never) => string>;

const audits = new AuditCache();
export const handlers = {
    GUILD_AUDIT_LOG_ENTRY_CREATE({ payload }) {
        switch (payload.action_type) {
            case AuditLogEvents.MemberBanAdd:
                audits.push(auditKey.ban(payload.guild_id, payload.target_id!), payload.user_id, payload.reason);
                break;
            case AuditLogEvents.MemberBanRemove:
                audits.push(auditKey.unban(payload.guild_id, payload.target_id!), payload.user_id, payload.reason);
                break;
            case AuditLogEvents.MemberRoleUpdate:
            case AuditLogEvents.MemberUpdate:
                for (const entry of payload.changes ?? []) {
                    switch (entry.key) {
                        case '$add':
                            for (const role of entry.new_value)
                                audits.push(auditKey.addRole(role.id, payload.target_id!), payload.user_id, payload.reason);
                            break;
                        case '$remove':
                            for (const role of entry.new_value)
                                audits.push(auditKey.removeRole(role.id, payload.target_id!), payload.user_id, payload.reason);
                            break;
                        case 'nick':
                            audits.push(auditKey.setNick(
                                payload.guild_id,
                                payload.target_id!,
                                entry.old_value,
                                entry.new_value
                            ), payload.user_id, payload.reason);
                            break;
                        case 'avatar':
                            audits.push(auditKey.setAvatar(
                                payload.guild_id,
                                payload.target_id!,
                                memberAvatarUrl(payload.guild_id, payload.target_id!, { avatar: entry.old_value ?? undefined, format: 'webp' }),
                                memberAvatarUrl(payload.guild_id, payload.target_id!, { avatar: entry.new_value ?? undefined, format: 'webp' })
                            ), payload.user_id, payload.reason);
                            break;
                        case 'communication_disabled_until':
                            audits.push(auditKey.setTimeout(
                                payload.guild_id,
                                payload.target_id!,
                                toInstant(entry.old_value),
                                toInstant(entry.new_value)
                            ), payload.user_id, payload.reason);
                            break;
                    }
                }
                break;
        }
        return [];
    },
    async GUILD_CREATE({ payload, config, database }) {
        await using transaction = await database.edit();
        const guildId = BigInt(payload.id);
        await transaction.lockGuild(guildId);

        if (!('name' in payload)) {
            await transaction.upsertGuild({ id: guildId, name: null });
            await transaction.commit();
            return [];
        }

        await transaction.upsertGuild({ id: guildId, name: payload.name });
        await transaction.setRoles(guildId, payload.roles.map(r => ({
            id: BigInt(r.id),
            name: r.name
        })));

        await upsertMembersByGuild(transaction, guildId, payload.members);
        if (payload.member_count === payload.members.length)
            await transaction.pruneMembers(guildId, payload.members.map(m => BigInt(m.user.id)));

        const otherMemberUpdates = await upsertMembersByUser(transaction, payload.members.map(m => m.user));

        await transaction.commit();

        return toMemberUpdates(config, otherMemberUpdates);
    },
    async GUILD_DELETE({ payload, database }) {
        if (payload.unavailable !== true) {
            await using transaction = await database.edit();
            await transaction.deleteGuild(BigInt(payload.id));
            await transaction.commit();
        }
        return [];
    },
    async GUILD_UPDATE({ payload, database }) {
        await using transaction = await database.edit();
        const guildId = BigInt(payload.id);
        await transaction.lockGuild(guildId);
        await transaction.upsertGuild({
            id: guildId,
            name: payload.name
        });
        await transaction.commit();
        return [];
    },
    async * GUILD_BAN_ADD({ payload, config, database }) {
        await using transaction = await database.edit();
        const guildId = BigInt(payload.guild_id);
        const userId = BigInt(payload.user.id);
        await transaction.lockUsers([userId]);
        const member = await transaction.getMember(guildId, userId);
        const otherMemberUpdates = await upsertMembersByUser(transaction, [payload.user]);
        await transaction.commit();
        yield* toMemberUpdates(config, otherMemberUpdates);

        const c = await config.get(guildId);
        if (c.ignoreUsers.has(userId))
            return;
        const channelId = c.eventChannels.get('memberban');
        if (channelId === undefined)
            return;
        const [moderator, reason] = await audits.get(auditKey.ban(guildId, userId));
        yield {
            channelId,
            embed: embeds.userBanned(c.formatter, member ?? {
                userId,
                effectiveAvatar: avatarUrl({ user: payload.user }),
                effectiveDisplayName: payload.user.global_name ?? payload.user.username
            }, moderator, reason)
        };

    },
    async * GUILD_BAN_REMOVE({ payload, config, database }) {
        await using transaction = await database.edit();
        const guildId = BigInt(payload.guild_id);
        const userId = BigInt(payload.user.id);
        await transaction.lockUsers([userId]);
        const member = await transaction.getMember(guildId, userId);
        const otherMemberUpdates = await upsertMembersByUser(transaction, [payload.user]);
        await transaction.commit();
        yield* toMemberUpdates(config, otherMemberUpdates);

        const c = await config.get(guildId);
        if (c.ignoreUsers.has(userId))
            return;
        const channelId = c.eventChannels.get('memberunban');
        if (channelId === undefined)
            return;
        const [moderator, reason] = await audits.get(auditKey.unban(guildId, userId));
        yield {
            channelId,
            embed: embeds.userUnbanned(c.formatter, member ?? {
                userId,
                effectiveAvatar: avatarUrl({ user: payload.user }),
                effectiveDisplayName: payload.user.global_name ?? payload.user.username
            }, moderator, reason)
        };

    },
    async GUILD_ROLE_CREATE({ payload, database }) {
        await using transaction = await database.edit();
        const guildId = BigInt(payload.guild_id);
        await transaction.lockGuild(guildId);
        await transaction.upsertRole(guildId, {
            id: BigInt(payload.role.id),
            name: payload.role.name
        });
        await transaction.commit();
        return [];
    },
    async GUILD_ROLE_UPDATE({ payload, database }) {
        await using transaction = await database.edit();
        const guildId = BigInt(payload.guild_id);
        await transaction.lockGuild(guildId);
        await transaction.upsertRole(guildId, {
            id: BigInt(payload.role.id),
            name: payload.role.name
        });
        await transaction.commit();
        return [];
    },
    async GUILD_ROLE_DELETE({ payload, database }) {
        await using transaction = await database.edit();
        const guildId = BigInt(payload.guild_id);
        await transaction.lockGuild(guildId);
        await transaction.deleteRole(guildId, BigInt(payload.role_id));
        await transaction.commit();
        return [];
    },
    async * GUILD_MEMBER_ADD({ payload, config, database }) {
        await using transaction = await database.edit();
        const guildId = BigInt(payload.guild_id);
        const userId = BigInt(payload.user.id);
        await transaction.lockGuild(guildId);
        await transaction.lockUsers([userId]);
        const { memberUpdates } = await upsertMembersByGuild(transaction, guildId, [payload]);
        await transaction.setMembersRoles(guildId, [{
            userId,
            roleIds: payload.roles.map(BigInt)
        }]);
        const otherMemberUpdates = await upsertMembersByUser(transaction, [payload.user]);
        await transaction.commit();
        yield* toMemberUpdates(config, otherMemberUpdates);

        const c = await config.get(guildId);
        if (c.ignoreUsers.has(userId))
            return;
        const channelId = c.eventChannels.get('memberjoin');
        if (channelId === undefined)
            return;
        yield {
            channelId,
            embed: embeds.memberJoined(c.formatter, memberUpdates.at(0)?.new ?? {
                userId,
                effectiveAvatar: avatarUrl({ user: payload.user, guild: { id: guildId, avatar: payload.avatar } }),
                effectiveDisplayName: payload.nick ?? payload.user.global_name ?? payload.user.username
            }, Temporal.Instant.from(payload.joined_at!))
        };

    },
    async * GUILD_MEMBER_REMOVE({ payload, config, database }) {
        await using transaction = await database.edit();
        const guildId = BigInt(payload.guild_id);
        const userId = BigInt(payload.user.id);
        await transaction.lockGuild(guildId);
        await transaction.lockUsers([userId]);
        const deleted = await transaction.deleteMembers(guildId, [userId]);
        const otherMemberUpdates = await upsertMembersByUser(transaction, [payload.user]);
        await transaction.commit();
        yield* toMemberUpdates(config, otherMemberUpdates);

        const c = await config.get(guildId);
        if (c.ignoreUsers.has(userId))
            return;
        const channelId = c.eventChannels.get('memberleave');
        if (channelId === undefined)
            return;
        yield {
            channelId,
            embed: embeds.memberLeft(c.formatter, deleted.at(0) ?? {
                userId,
                effectiveAvatar: avatarUrl({ user: payload.user }),
                effectiveDisplayName: payload.user.global_name ?? payload.user.username
            })
        };
    },
    async * GUILD_MEMBER_UPDATE({ payload, config, database }) {
        await using transaction = await database.edit();
        const guildId = BigInt(payload.guild_id);
        const userId = BigInt(payload.user.id);
        await transaction.lockGuild(guildId);
        const { memberUpdates, roleUpdates } = await upsertMembersByGuild(transaction, guildId, [payload]);
        const otherMemberUpdates = await upsertMembersByUser(transaction, [payload.user]);
        await transaction.commit();
        yield* toMemberUpdates(config, [...memberUpdates, ...otherMemberUpdates]);
        yield* addRoleUpdates(config, guildId, roleUpdates, [memberUpdates.at(0)?.new ?? {
            userId,
            effectiveAvatar: avatarUrl({ user: payload.user, guild: { id: guildId, avatar: payload.avatar } }),
            effectiveDisplayName: payload.nick ?? payload.user.global_name ?? payload.user.username
        }]);
    },
    async * GUILD_MEMBERS_CHUNK({ payload, config, database }) {
        await using transaction = await database.edit();
        const guildId = BigInt(payload.guild_id);
        const userId = BigInt(payload.guild_id);
        await transaction.lockGuild(guildId);
        await transaction.lockUsers([userId]);
        await upsertMembersByGuild(transaction, guildId, payload.members);
        const otherMemberUpdates = await upsertMembersByUser(transaction, payload.members.map(m => m.user));
        await transaction.commit();
        yield* toMemberUpdates(config, otherMemberUpdates);
    },
    async * USER_UPDATE({ payload, config, database }) {
        await using transaction = await database.edit();
        const userId = BigInt(payload.id);
        await transaction.lockUsers([userId]);
        const otherMemberUpdates = await upsertMembersByUser(transaction, [payload]);
        await transaction.commit();
        yield* toMemberUpdates(config, otherMemberUpdates);
    },
    async MESSAGE_UPDATE({ payload, config, chatlog }) {
        if (payload.guild_id === undefined || payload.edited_timestamp === null)
            return [];

        const guildId = BigInt(payload.guild_id);
        const userId = BigInt(payload.author.id);
        const messageId = BigInt(payload.id);
        const messageChannelId = BigInt(payload.channel_id);

        const c = await config.get(guildId);
        if (c.ignoreUsers.has(userId))
            return [];
        const channelId = c.eventChannels.get('messageupdate');
        if (channelId === undefined)
            return [];

        const message = await chatlog.findMessage(messageId);
        return [{
            channelId,
            embed: embeds.messageUpdated(c.formatter, {
                userId,
                effectiveAvatar: avatarUrl({ user: payload.author, guild: { id: guildId, avatar: payload.member?.avatar } }),
                effectiveDisplayName: payload.member?.nick ?? payload.author.global_name ?? payload.author.username
            }, messageChannelId, messageId, message?.content ?? null, payload.content)
        }];
    },
    async MESSAGE_DELETE({ payload, config, chatlog, database }) {
        if (payload.guild_id === undefined)
            return [];

        const guildId = BigInt(payload.guild_id);
        const messageId = BigInt(payload.id);
        const messageChannelId = BigInt(payload.channel_id);

        const message = await chatlog.findMessage(messageId);
        const userId = message === null ? 0n : BigInt(message.userid);

        const c = await config.get(guildId);
        if (c.ignoreUsers.has(userId))
            return [];
        const channelId = c.eventChannels.get('messagedelete');
        if (channelId === undefined)
            return [];

        const user = await database.getMember(guildId, userId) ?? {
            userId,
            effectiveAvatar: defaultAvatarUrl(0n, '0'),
            effectiveDisplayName: 'unknown_user'
        };

        return [{
            channelId,
            embed: embeds.messageDeleted(c.formatter, user, messageChannelId, messageId, message?.content ?? null)
        }];
    }
} satisfies { [P in GatewayDispatchEventNames]?: (context: {
    payload: GatewayDispatchData[P];
    database: DiscordCacheRepository;
    chatlog: MessageLogService;
    config: EventLoggerConfig;
}) => Awaitable<AsyncIterable<DiscordLoggedEvent> | Iterable<DiscordLoggedEvent>> };

interface EventLoggerConfig extends AsyncCache<bigint, EventLoggerGuildConfig> { }
interface EventLoggerGuildConfig extends EventLogConfig { formatter: IFormatter; };

async function upsertMembersByUser(transaction: CacheTransaction, users: DiscordUser[]): Promise<UpsertBulkResult<GuildMember>> {
    return await transaction.upsertMembersByUser(users.map(u => ({
        id: BigInt(u.id),
        avatar: avatarUrl({ user: u }),
        displayName: u.global_name ?? u.username
    })));
}

async function upsertMembersByGuild(transaction: CacheTransaction, guildId: bigint, members: Array<Pick<DiscordMemberWithUser, 'user' | 'nick' | 'avatar' | 'communication_disabled_until' | 'roles'>>): Promise<{
    memberUpdates: UpsertBulkResult<GuildMember>;
    roleUpdates: SetMemberRolesResult[];
}> {
    await transaction.lockUsers(members.map(m => BigInt(m.user.id)));
    await transaction.upsertUsers(members.map(m => m.user).map(u => ({
        id: BigInt(u.id),
        username: u.username,
        avatar: avatarUrl({ user: u }),
        displayName: u.global_name,
        bot: u.bot === true
    })));
    return {
        memberUpdates: await transaction.upsertMembersByGuild(guildId, members.map(m => ({
            userId: BigInt(m.user.id),
            avatar: memberAvatarUrl(guildId, m.user.id, { avatar: m.avatar ?? undefined, format: 'webp' }),
            effectiveAvatar: avatarUrl({ user: m.user, guild: { id: guildId, avatar: m.avatar } }),
            displayName: m.nick,
            effectiveDisplayName: m.nick ?? m.user.global_name ?? m.user.username,
            timedOutUntil: toInstant(m.communication_disabled_until)
        }))),
        roleUpdates: await transaction.setMembersRoles(guildId, members.map(m => ({
            userId: BigInt(m.user.id),
            roleIds: m.roles.map(BigInt)
        })))
    };
}
function toInstant(value: string | null | undefined): Temporal.Instant | null {
    return typeof value === 'string'
        ? Temporal.Instant.from(value)
        : null;
}

async function* toMemberUpdates(config: EventLoggerConfig, members: UpsertBulkResult<GuildMember>): AsyncIterable<DiscordLoggedEvent> {
    const result = createPushIterable<DiscordLoggedEvent | null>();
    const pending = [];
    for (const { old, new: member } of members) {
        if (old === undefined)
            continue;
        const c = await config.get(member.guildId);
        if (c.ignoreUsers.has(member.userId))
            continue;
        if (member.effectiveAvatar !== old.effectiveAvatar)
            pending.push(avatarChanged(c, member, old).then(result.next));
        if (member.effectiveDisplayName !== old.effectiveDisplayName)
            pending.push(nickChanged(c, member, old).then(result.next));
        if (member.timedOutUntil?.epochMilliseconds !== old.timedOutUntil?.epochMilliseconds)
            pending.push(timeoutChanged(c, member, old).then(result.next));
    }
    Promise.all(pending).then(() => result.return(), result.throw);
    for await (const item of result.items)
        if (item !== null)
            yield item;
}
async function avatarChanged(config: EventLoggerGuildConfig, member: Attributes<GuildMember>, old: Attributes<GuildMember>): Promise<DiscordLoggedEvent | null> {
    const channelId = config.eventChannels.get('avatarupdate');
    if (channelId === undefined)
        return null;

    const [moderator, reason] = member.avatar === old.avatar
        ? [member.userId, 'Global user updated']
        : await audits.get(auditKey.setAvatar(member.guildId, member.userId, old.avatar, member.avatar));

    return {
        channelId,
        embed: embeds.avatarChanged(config.formatter, member, old.effectiveAvatar, moderator, reason)
    };
}
async function nickChanged(config: EventLoggerGuildConfig, member: Attributes<GuildMember>, old: Attributes<GuildMember>): Promise<DiscordLoggedEvent | null> {
    const channelId = config.eventChannels.get('nickupdate') ?? config.eventChannels.get('nameupdate');
    if (channelId === undefined)
        return null;

    const [moderator, reason] = member.displayName === old.displayName
        ? [member.userId, 'Global user updated']
        : await audits.get(auditKey.setNick(member.guildId, member.userId, old.displayName, member.displayName));
    return {
        channelId,
        embed: embeds.nameChanged(config.formatter, member, old.effectiveDisplayName, moderator, reason)
    };
}
async function timeoutChanged(config: EventLoggerGuildConfig, member: Attributes<GuildMember>, old: Attributes<GuildMember>): Promise<DiscordLoggedEvent | null> {
    const channelId = old.timedOutUntil === null
        ? config.eventChannels.get('membertimeout')
        : config.eventChannels.get('membertimeoutclear');
    if (channelId === undefined)
        return null;

    const [moderator, reason] = await audits.get(auditKey.setTimeout(member.guildId, member.userId, old.timedOutUntil, member.timedOutUntil));

    return {
        channelId,
        embed: embeds.timeoutChanged(config.formatter, member, old.timedOutUntil, moderator, reason)
    };
}

async function* addRoleUpdates(config: EventLoggerConfig, guildId: bigint, updates: SetMemberRolesResult[], members: EmbedUserInfo[]): AsyncGenerator<DiscordLoggedEvent, void, void> {
    const memberLookup = new Map(members.map(m => [m.userId, m]));
    const c = await config.get(guildId);
    const result = createPushIterable<DiscordLoggedEvent | null>();
    const pending = [];
    for (const update of updates) {
        if (c.ignoreUsers.has(update.userId))
            continue;
        const member = memberLookup.get(update.userId);
        if (member !== undefined) {
            for (const roleId of update.addedRoles)
                pending.push(roleAdded(c, member, roleId).then(result.next));
            for (const roleId of update.removedRoles)
                pending.push(roleRemoved(c, member, roleId).then(result.next));
        }
    }
    Promise.all(pending).then(() => result.return(), result.throw);
    for await (const item of result.items)
        if (item !== null)
            yield item;
}
async function roleAdded(config: EventLoggerGuildConfig, member: EmbedUserInfo, roleId: bigint): Promise<DiscordLoggedEvent | null> {
    const channelId = config.eventChannels.get(`role:${roleId}`);
    if (channelId === undefined)
        return null;

    const [moderator, reason] = await audits.get(auditKey.addRole(roleId, member.userId));

    return {
        channelId,
        embed: embeds.roleAdded(config.formatter, member, roleId, moderator, reason)
    };
}
async function roleRemoved(config: EventLoggerGuildConfig, member: EmbedUserInfo, roleId: bigint): Promise<DiscordLoggedEvent | null> {
    const channelId = config.eventChannels.get(`role:${roleId}`);
    if (channelId === undefined)
        return null;

    const [moderator, reason] = await audits.get(auditKey.removeRole(roleId, member.userId));

    return {
        channelId,
        embed: embeds.roleRemoved(config.formatter, member, roleId, moderator, reason)
    };
}

function avatarUrl(options: {
    user: {
        id: BigString;
        discriminator: string;
        avatar: BigString | null | undefined;
    };
    guild?: {
        id: BigString;
        avatar: BigString | null | undefined;
    };
}): string {
    if (options.guild !== undefined) {
        return memberAvatarUrl(options.guild.id, options.user.id, { format: 'webp', avatar: options.guild.avatar ?? undefined })
            ?? displayAvatarUrl(options.user.id, options.user.discriminator, options.user.avatar ?? undefined, { format: 'webp' });
    }
    return displayAvatarUrl(options.user.id, options.user.discriminator, options.user.avatar ?? undefined, { format: 'webp' });
}
