import type { GatewayDispatchData } from '@blargbot/discord-gateway';
import type { ChatLogMessage } from '@blargbot/domain';
import type { IFormatter } from '@blargbot/formatting';
import type { EventLogConfig } from '@blargbot/settings';
import type { AsyncCache } from '@blargbot/util';
import type { BigString, DiscordAuditLogChange, DiscordAuditLogEntry, DiscordEmbed, DiscordMember, DiscordMemberWithUser, DiscordUser, GatewayDispatchEventNames } from '@discordeno/types';
import { AuditLogEvents } from '@discordeno/types';
import type { ImageOptions } from '@discordeno/utils';
import { defaultAvatarUrl, displayAvatarUrl, memberAvatarUrl } from '@discordeno/utils';

import { AuditCache } from './AuditCache.js';
import type { User } from './db/DataModel.js';
import type { DiscordCacheRepository, UpsertedUser } from './db/DiscordCacheRepository.js';
import type { EmbedUserInfo } from './embeds.js';
import { embeds } from './embeds.js';
import type { DiscordLoggedEvent, MessageLogService } from './eventStream.js';

const avatarOptions: ImageOptions = { format: 'webp', size: 512 };
export class ChangeFeed implements Disposable {
    readonly #database: DiscordCacheRepository;
    readonly #messages: MessageLogService;
    readonly #guildConfig: AsyncCache<bigint, GuildConfig>;
    readonly #auditLogs: AuditCache;

    public readonly handlers = {
        GUILD_CREATE: x => this.#handleGuildCreate(x),
        GUILD_DELETE: x => this.#handleGuildDelete(x),
        GUILD_BAN_ADD: x => this.#handleBanAdd(x),
        GUILD_BAN_REMOVE: x => this.#handleBanRemove(x),
        GUILD_AUDIT_LOG_ENTRY_CREATE: x => this.#handleAuditLogEntry(x),
        GUILD_MEMBER_ADD: x => this.#handleMemberAdd(x),
        GUILD_MEMBERS_CHUNK: x => this.#handleMemberChunk(x),
        GUILD_MEMBER_UPDATE: x => this.#handleMemberUpdate(x),
        GUILD_MEMBER_REMOVE: x => this.#handleMemberRemove(x),
        GUILD_ROLE_DELETE: x => this.#handleRoleDelete(x),
        MESSAGE_UPDATE: x => this.#handleMessageUpdate(x),
        MESSAGE_DELETE: x => this.#handleMessageDelete(x),
        MESSAGE_DELETE_BULK: x => this.#handleMessageBulkDelete(x)
    } satisfies ChangeFeedMethods;

    public constructor(
        database: DiscordCacheRepository,
        messages: MessageLogService,
        guildConfig: AsyncCache<bigint, GuildConfig>
    ) {
        this.#database = database;
        this.#messages = messages;
        this.#guildConfig = guildConfig;
        this.#auditLogs = new AuditCache();
    }

    public [Symbol.dispose](): void {
        this.#auditLogs[Symbol.dispose]();
    }

    async #handleGuildCreate(payload: GatewayDispatchData['GUILD_CREATE']): Promise<AsyncGenerator<DiscordLoggedEvent> | []> {
        if (!('members' in payload))
            return [];

        const guildId = BigInt(payload.id);
        await this.#database.pruneRoles(guildId, payload.roles.map(x => BigInt(x.id)));
        const results = await this.#upsertMembers(guildId, payload.members, false);
        if (payload.member_count === payload.members.length)
            await this.#database.pruneMembers(guildId, payload.members.map(m => BigInt(m.user.id)));
        return results;
    }

    async #handleGuildDelete(payload: GatewayDispatchData['GUILD_DELETE']): Promise<[]> {
        if (payload.unavailable !== true)
            await this.#database.deleteGuild(BigInt(payload.id));
        return [];
    }

    async #handleBanAdd(payload: GatewayDispatchData['GUILD_BAN_ADD']): Promise<DiscordLoggedEvent[]> {
        const guildId = BigInt(payload.guild_id);
        const userId = BigInt(payload.user.id);
        const config = await this.#guildConfig.get(guildId);
        if (config.ignoreUsers.has(userId))
            return [];

        const channelId = config.eventChannels.get('memberban');
        if (channelId === undefined)
            return [];

        const member = await this.#database.getGuildMember(guildId, userId);
        const userInfo = toUserInfo({ user: member ?? payload.user, guildId });
        return [await this.#eventWithAudit({
            channelId,
            guildId,
            type: AuditLogEvents.MemberBanAdd,
            target: userId,
            createEmbed: (mod, reason) => embeds.userBanned(config.formatter, userInfo, mod, reason)
        })];

    }

    async #handleBanRemove(payload: GatewayDispatchData['GUILD_BAN_REMOVE']): Promise<DiscordLoggedEvent[]> {
        const guildId = BigInt(payload.guild_id);
        const userId = BigInt(payload.user.id);
        const config = await this.#guildConfig.get(guildId);
        if (config.ignoreUsers.has(userId))
            return [];

        const channelId = config.eventChannels.get('memberunban');
        if (channelId === undefined)
            return [];

        const member = await this.#database.getGuildMember(guildId, userId);
        const userInfo = toUserInfo({ user: member ?? payload.user, guildId });
        return [await this.#eventWithAudit({
            channelId,
            guildId,
            type: AuditLogEvents.MemberBanRemove,
            target: userId,
            createEmbed: (mod, reason) => embeds.userUnbanned(config.formatter, userInfo, mod, reason)
        })];
    }

    async #handleAuditLogEntry(payload: GatewayDispatchData['GUILD_AUDIT_LOG_ENTRY_CREATE']): Promise<AsyncGenerator<DiscordLoggedEvent> | []> {
        const guildId = BigInt(payload.guild_id);
        const pending = this.#auditLogs.emit(guildId, payload);
        if (
            payload.action_type !== AuditLogEvents.MemberKick
            || typeof payload.target_id !== 'string'
        ) {
            await pending;
            return [];
        }

        const userId = BigInt(payload.target_id);
        const audit = (async () => {
            const config = await this.#guildConfig.get(guildId);
            if (config.ignoreUsers.has(userId))
                return [];

            const channelId = config.eventChannels.get('kick');
            if (channelId === undefined)
                return [];

            let userInfo = unknownUser;
            const member = await this.#database.getGuildMember(guildId, userId);
            if (member !== undefined) {
                userInfo = toUserInfo({ user: member, guildId });
            }

            return [{
                channelId,
                embed: embeds.userKicked(config.formatter, userInfo, payload.user_id, payload.reason)
            }];
        })();
        audit.catch(() => { });
        await pending;
        return flatAsyncIterable([audit]);

    }

    async #handleMemberAdd(payload: GatewayDispatchData['GUILD_MEMBER_ADD']): Promise<AsyncGenerator<DiscordLoggedEvent>> {
        const guildId = BigInt(payload.guild_id);
        const userId = BigInt(payload.user.id);
        return flatAsyncIterable([
            await this.#upsertMembers(guildId, [payload], false),
            (async () => {
                const config = await this.#guildConfig.get(guildId);
                if (config.ignoreUsers.has(userId))
                    return [];

                const channelId = config.eventChannels.get('memberjoin');
                if (channelId === undefined)
                    return [];

                return [{
                    channelId,
                    embed: embeds.memberJoined(
                        config.formatter,
                        toUserInfo({ user: payload.user, guildId }),
                        toInstant(payload.joined_at) ?? Temporal.Now.instant()
                    )
                }];
            })()
        ]);

    }

    async #handleMemberChunk(payload: GatewayDispatchData['GUILD_MEMBERS_CHUNK']): Promise<AsyncGenerator<DiscordLoggedEvent>> {
        return await this.#upsertMembers(BigInt(payload.guild_id), payload.members, false);
    }

    async #handleMemberUpdate(payload: GatewayDispatchData['GUILD_MEMBER_UPDATE']): Promise<AsyncGenerator<DiscordLoggedEvent>> {
        return await this.#upsertMembers(BigInt(payload.guild_id), [payload], true);
    }

    async #handleMemberRemove(payload: GatewayDispatchData['GUILD_MEMBER_REMOVE']): Promise<AsyncGenerator<DiscordLoggedEvent>> {
        const guildId = BigInt(payload.guild_id);
        const userId = BigInt(payload.user.id);
        const member = await this.#database.markGuildMemberLeft(guildId, userId);
        return flatAsyncIterable([
            (async () => {
                const config = await this.#guildConfig.get(guildId);
                if (config.ignoreUsers.has(userId))
                    return [];
                const channelId = config.eventChannels.get('memberleave');
                if (channelId === undefined)
                    return [];
                return [{
                    channelId,
                    embed: embeds.memberLeft(
                        config.formatter,
                        toUserInfo({ user: member ?? payload.user, guildId })
                    )
                }];
            })()
        ]);
    }

    async #handleRoleDelete(payload: GatewayDispatchData['GUILD_ROLE_DELETE']): Promise<[]> {
        await this.#database.deleteRole(BigInt(payload.guild_id), BigInt(payload.role_id));
        return [];
    }

    async #handleMessageUpdate(payload: GatewayDispatchData['MESSAGE_UPDATE']): Promise<DiscordLoggedEvent[]> {
        if (payload.guild_id === undefined || typeof payload.edited_timestamp !== 'string' || typeof payload.content !== 'string')
            return [];

        const guildId = BigInt(payload.guild_id);
        const messageId = BigInt(payload.id);
        const messageChannelId = BigInt(payload.channel_id);
        const config = await this.#guildConfig.get(guildId);
        const channelId = config.eventChannels.get('messageupdate');
        if (channelId === undefined)
            return [];

        let author;
        let oldMessage;
        if (typeof payload.author !== 'object') {
            ({ author, oldMessage } = await this.#getAuthorAndMessage(guildId, messageId, config));
            if (author === undefined)
                return [];
        } else {
            const authorId = BigInt(payload.author.id);
            if (config.ignoreUsers.has(authorId))
                return [];
            oldMessage = await this.#messages.findMessage(messageId);
            author = toUserInfo({
                user: payload.member === undefined
                    ? await this.#database.getGuildMember(guildId, authorId) ?? payload.author
                    : {
                        ...payload.member as DiscordMember,
                        user: payload.author
                    },
                guildId
            });
        }

        if (oldMessage?.content === payload.content)
            return [];

        return [{
            channelId,
            embed: embeds.messageUpdated(
                config.formatter,
                author,
                messageChannelId,
                messageId,
                oldMessage?.content,
                payload.content
            )
        }];
    }

    async #handleMessageDelete(payload: GatewayDispatchData['MESSAGE_DELETE']): Promise<DiscordLoggedEvent[]> {
        if (payload.guild_id === undefined)
            return [];

        const guildId = BigInt(payload.guild_id);
        const messageId = BigInt(payload.id);
        const messageChannelId = BigInt(payload.channel_id);
        const config = await this.#guildConfig.get(guildId);
        const channelId = config.eventChannels.get('messagedelete');
        if (channelId === undefined)
            return [];

        const { userId, author, oldMessage } = await this.#getAuthorAndMessage(guildId, messageId, config);
        if (author === undefined)
            return [];

        return [await this.#eventWithAudit({
            channelId,
            guildId,
            type: AuditLogEvents.MessageDelete,
            target: userId ?? undefined,
            filter: x => x.options?.channel_id === payload.channel_id,
            createEmbed: (mod, reason) => embeds.messageDeleted(
                config.formatter,
                author,
                messageChannelId,
                messageId,
                oldMessage?.content,
                mod,
                reason
            )
        })];
    }

    async #handleMessageBulkDelete(payload: GatewayDispatchData['MESSAGE_DELETE_BULK']): Promise<DiscordLoggedEvent[]> {
        if (payload.guild_id === undefined)
            return [];

        const guildId = BigInt(payload.guild_id);
        const messageChannelId = BigInt(payload.channel_id);
        const config = await this.#guildConfig.get(guildId);
        const channelId = config.eventChannels.get('messagedelete');
        if (channelId === undefined)
            return [];

        const audit = await this.#eventWithAudit({
            channelId,
            guildId,
            type: AuditLogEvents.MessageBulkDelete,
            target: messageChannelId,
            filter: x => Number(x.options?.count) === payload.ids.length,
            createEmbed: (mod, reason) => ({
                title: mod?.toString(),
                description: reason ?? undefined
            })
        });
        const mod = typeof audit.embed.title === 'string' ? BigInt(audit.embed.title) : null;
        const reason = audit.embed.description ?? null;

        const messages = await Promise.all(payload.ids.map(BigInt).map(async messageId => ({
            id: messageId,
            ...await this.#getAuthorAndMessage(guildId, messageId, config)
        })));
        const results = [];

        for (const message of messages) {
            if (message.author === undefined)
                continue;

            results.push({
                channelId,
                embed: embeds.messageDeleted(
                    config.formatter,
                    message.author,
                    messageChannelId,
                    message.id,
                    message.oldMessage?.content,
                    mod,
                    reason
                )
            });
        }

        results.push({
            channelId,
            embed: embeds.messageBulkDelete(config.formatter, channelId, payload.ids.length, mod, reason)
        });

        return results;
    }

    async #getAuthorAndMessage(guildId: bigint, messageId: bigint, config: GuildConfig): Promise<{
        userId: bigint | null;
        author: EmbedUserInfo | undefined;
        oldMessage: ChatLogMessage | null;
    }> {
        const oldMessage = await this.#messages.findMessage(messageId);
        if (oldMessage === null)
            return { author: unknownUser, oldMessage, userId: null };

        const userId = BigInt(oldMessage.userid);
        if (config.ignoreUsers.has(userId))
            return { author: undefined, oldMessage: null, userId: null };

        const member = await this.#database.getGuildMember(guildId, userId);
        if (member === undefined)
            return { userId, author: unknownUser, oldMessage };

        return {
            userId,
            author: toUserInfo({ user: member, guildId }),
            oldMessage
        };
    }

    async #eventWithAudit(options: {
        channelId: bigint;
        guildId: bigint;
        type: AuditLogEvents | null;
        target?: bigint | null;
        changes?: { [P in DiscordAuditLogChange as P['key']]?: (change: P) => boolean };
        filter?: (audit: DiscordAuditLogEntry) => boolean;
        createEmbed: (moderatorId: bigint | null, reason: string | null) => DiscordEmbed;
    }): Promise<DiscordLoggedEvent> {
        const auditLog = options.type !== null
            ? await this.#auditLogs.find({
                ...options,
                type: options.type
            })
            : null;

        return {
            channelId: options.channelId,
            embed: options.createEmbed(
                typeof auditLog?.user_id === 'string' ? BigInt(auditLog.user_id) : null,
                auditLog?.reason ?? null
            )
        };
    }

    async #upsertMembers(
        guildId: bigint,
        members: Iterable<Pick<DiscordMemberWithUser, 'user' | 'nick' | 'roles' | 'avatar' | 'communication_disabled_until'>>,
        lookForAudits: boolean
    ): Promise<AsyncGenerator<DiscordLoggedEvent>> {
        const memberUpdates = await this.#database.upsertUsers(Iterator.from(members).map(x => ({
            guildId,
            userId: BigInt(x.user.id),
            username: x.user.username,
            discriminator: x.user.discriminator,
            globalName: x.user.global_name,
            globalAvatar: x.user.avatar,
            guildName: x.nick ?? null,
            guildAvatar: x.avatar ?? null,
            roles: new Set(x.roles.map(BigInt)),
            timedOutUntil: toInstant(x.communication_disabled_until)
        })));

        return flatAsyncIterable(memberUpdates.map(async (member) => {
            if (member.created)
                return [];
            const config = await this.#guildConfig.get(member.guildId);
            if (config.ignoreUsers.has(member.userId))
                return [];
            const userInfo = toUserInfo({ user: member, guildId });

            const oldDisplayName = member.guildName.old ?? member.globalName.old ?? member.username.old;
            const newDisplayName = member.guildName.new ?? member.globalName.new ?? member.username.new;
            const changes: Array<Awaitable<DiscordLoggedEvent>> = [];
            if (oldDisplayName !== newDisplayName) {
                const channelId = config.eventChannels.get('nickupdate');
                if (channelId !== undefined) {
                    if (member.guildName.old !== member.guildName.new) {
                        changes.push(this.#eventWithAudit({
                            channelId,
                            guildId: member.guildId,
                            type: lookForAudits ? AuditLogEvents.MemberUpdate : null,
                            target: member.userId,
                            changes: { nick: v => (v.new_value ?? null) === member.guildName.new },
                            createEmbed: (mod, reason) => embeds.nameChanged(config.formatter, userInfo, oldDisplayName, mod, reason)
                        }));
                    } else {
                        changes.push({
                            channelId,
                            embed: embeds.nameChanged(config.formatter, userInfo, oldDisplayName, null, null)
                        });
                    }
                }
            }

            const oldAvatar = toAvatar(member, 'old');
            const newAvatar = toAvatar(member, 'new');
            if (oldAvatar !== newAvatar) {
                const channelId = config.eventChannels.get('avatarupdate');
                if (channelId !== undefined) {
                    if (member.guildAvatar.old !== member.guildAvatar.new) {
                        changes.push(this.#eventWithAudit({
                            channelId,
                            guildId: member.guildId,
                            type: lookForAudits ? AuditLogEvents.MemberUpdate : null,
                            target: member.userId,
                            changes: {
                                avatar: x => (x.new_value ?? null) === member.guildAvatar.new
                            },
                            createEmbed: (mod, reason) => embeds.avatarChanged(config.formatter, userInfo, oldAvatar, mod, reason)
                        }));
                    } else {
                        changes.push({
                            channelId,
                            embed: embeds.avatarChanged(config.formatter, userInfo, oldAvatar, null, null)
                        });
                    }
                }
            }

            if (member.timedOutUntil.old?.epochMilliseconds !== member.timedOutUntil.new?.epochMilliseconds) {
                const current = member.timedOutUntil.new;
                const channelId = config.eventChannels.get(member.timedOutUntil.new === null ? 'membertimeoutclear' : 'membertimeout');
                if (channelId !== undefined) {
                    changes.push(this.#eventWithAudit({
                        channelId,
                        guildId: member.guildId,
                        type: lookForAudits ? AuditLogEvents.MemberUpdate : null,
                        target: member.userId,
                        changes: {
                            communication_disabled_until: current !== null
                                ? x => typeof x.new_value === 'string' && Temporal.Instant.from(x.new_value).epochMilliseconds === current.epochMilliseconds
                                : x => typeof x.new_value !== 'string'
                        },
                        createEmbed: (mod, reason) => embeds.timeoutChanged(config.formatter, userInfo, member.timedOutUntil.new, mod, reason)
                    }));
                }
            }

            for (const role of member.roles.old.difference(member.roles.new)) {
                const channelId = config.eventChannels.get(`role:${role}`);
                if (channelId !== undefined) {
                    const roleStr = role.toString();
                    changes.push(this.#eventWithAudit({
                        channelId,
                        guildId: member.guildId,
                        type: lookForAudits ? AuditLogEvents.MemberRoleUpdate : null,
                        target: member.userId,
                        changes: {
                            $remove: x => x.new_value.some(x => x.id === roleStr)
                        },
                        createEmbed: (mod, reason) => embeds.roleRemoved(config.formatter, userInfo, role, mod, reason)
                    }));
                }
            }

            for (const role of member.roles.new.difference(member.roles.old)) {
                const channelId = config.eventChannels.get(`role:${role}`);
                if (channelId !== undefined) {
                    const roleStr = role.toString();
                    changes.push(this.#eventWithAudit({
                        channelId,
                        guildId: member.guildId,
                        type: lookForAudits ? AuditLogEvents.MemberRoleUpdate : null,
                        target: member.userId,
                        changes: {
                            $add: x => x.new_value.some(x => x.id === roleStr)
                        },
                        createEmbed: (mod, reason) => embeds.roleAdded(config.formatter, userInfo, role, mod, reason)
                    }));
                }
            }
            // eslint-disable-next-line @typescript-eslint/await-thenable
            return await Promise.all(changes);
        }));
    }
}

const unknownUser: EmbedUserInfo = {
    userId: 0n,
    avatarUrl: defaultAvatarUrl(0n, '0'),
    displayName: 'Deleted User'
};

type MaybeDelta<T> = { [P in keyof T]: T[P] | { old: T[P]; new: T[P]; } };
function current<T>(value: T | { old: T; new: T; }): T {
    return typeof value === 'object'
        && value !== null
        && 'old' in value
        && 'new' in value
        ? value.new
        : value;
}
function toUserInfo(options: {
    user: MaybeDelta<Omit<User, 'deletedTimestamp'>> | DiscordMemberWithUser | DiscordUser;
    guildId: BigString;
}): EmbedUserInfo {
    const { user: member, guildId } = options;
    const user = 'user' in member ? member.user : member;

    const userId = BigInt('userId' in user ? current(user.userId) : user.id);
    const discriminator = current(user.discriminator);
    const username = current(user.username);
    const globalName = 'globalName' in user ? current(user.globalName) : user.global_name;
    const globalAvatar = 'globalAvatar' in user ? current(user.globalAvatar) : user.avatar;
    const guildName = 'guildName' in member ? current(member.guildName) : 'nick' in member ? member.nick : undefined;
    const guildAvatar = 'guildAvatar' in member ? current(member.guildAvatar) : member.avatar;

    return {
        userId,
        displayName: guildName ?? globalName ?? username,
        avatarUrl: memberAvatarUrl(guildId, userId, { avatar: guildAvatar ?? undefined, ...avatarOptions })
            ?? displayAvatarUrl(userId, discriminator, globalAvatar ?? undefined, avatarOptions)
    };
}

function toAvatar(member: UpsertedUser, kind: 'old' | 'new'): string {
    return memberAvatarUrl(member.guildId, member.userId, { avatar: member.guildAvatar[kind] ?? undefined, ...avatarOptions })
        ?? displayAvatarUrl(member.userId, member.discriminator[kind], member.globalAvatar[kind] ?? undefined, avatarOptions);
}

interface GuildConfig extends Readonly<EventLogConfig> {
    readonly formatter: IFormatter;
}

export type ChangeFeedMethods = {
    [P in GatewayDispatchEventNames]?: (payload: GatewayDispatchData[P]) => Promise<AsyncIterable<DiscordLoggedEvent> | Iterable<DiscordLoggedEvent>> | Iterable<DiscordLoggedEvent>
}

function toInstant(value: string | null | undefined): Temporal.Instant | null {
    return typeof value === 'string' ? Temporal.Instant.from(value) : null;
}

export interface AuditSource {
    find(options: {
        guildId: bigint;
        type: AuditLogEvents;
        target?: bigint | null;
        changes?: { [P in DiscordAuditLogChange as P['key']]?: (change: P) => boolean };
        filter?: (audit: DiscordAuditLogEntry) => boolean;
    }): Promise<DiscordAuditLogEntry | null>;
}

function flatAsyncIterable<T>(sources: Array<Awaitable<AsyncIterable<T> | Iterable<Awaitable<T>>>>): AsyncGenerator<T> {
    for (const source of sources)
        Promise.resolve(source).catch(() => { });
    return (async function* () {
        for (const source of sources)
            yield* await source;
    })();
}
