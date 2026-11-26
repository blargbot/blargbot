import { randomUUID } from 'node:crypto';

import type { BBTagContext } from '@blargbot/bbtag-engine';
import { ChannelType, createTagVariableScopeFactory, DiscordPermissions, SubtagProvider, subtags, templates, VariablesProvider } from '@blargbot/bbtag-engine';
import type { ApiResult } from '@blargbot/bbtag-engine/subtags';
import Emote from '@blargbot/discord-emote';
import type { GuildStore, TagStore, TagVariableStore } from '@blargbot/domain';
import type { DomainWhitelistClient } from '@blargbot/domain-whitelist';
import type { Logger } from '@blargbot/logger';
import type { AsyncRegexRunner, sleep } from '@blargbot/util';
import { memoize } from '@blargbot/util';
import type { RestManager } from '@discordeno/rest';
import Brainfuck from 'brainfuck-node';

import type { BBTagContextMetadata } from './types.js';

export interface BBTagServiceOptions {
    readonly discord: RestManager;
    readonly logger: Logger;
    readonly database: TagVariableStore;
    readonly defaultPrefix: string;
    readonly scheduler: Pick<BBTagChannel, 'suspend'>;
    readonly dump: DumpChannel;
    readonly regex: AsyncRegexRunner;
    readonly fetch: typeof fetch;
    readonly sleep: typeof sleep;
}
type SubtagFeatures = typeof subtags[keyof typeof subtags] extends new (arg: infer R) => unknown ? R : never;
export class BBTagService {
    readonly #metadata = new WeakMap<BBTagContext, BBTagContextMetadata>();

    readonly #discord: RestManager;
    readonly #logger: Logger;
    readonly #defaultPrefix: string;
    readonly #subtags: SubtagProvider;
    readonly #scheduler: Pick<BBTagChannel, 'suspend'>;
    readonly #fetch: typeof fetch;
    readonly #sleep: typeof sleep;
    readonly #dump: DumpChannel;
    readonly #variables: TagVariableStore;
    readonly #tags: TagStore;
    readonly #guilds: GuildStore;
    readonly #regex: AsyncRegexRunner;
    readonly #brainfuck: Brainfuck;
    readonly #domains: DomainWhitelistClient;

    public constructor(options: BBTagServiceOptions) {
        this.#discord = options.discord;
        this.#logger = options.logger;
        this.#defaultPrefix = options.defaultPrefix;
        this.#sleep = options.sleep;
        this.#fetch = options.fetch;
        this.#scheduler = options.scheduler;
        this.#dump = options.dump;
        this.#variables = options.database;
        this.#regex = options.regex;
        const features = this.#createFeatures();
        this.#subtags = new SubtagProvider(Object.values(subtags).map(cls => new cls(features)));
        this.#brainfuck = new Brainfuck();
    }

    #createFeatures(): SubtagFeatures {
        const discordGet = <Args extends readonly unknown[], Entity, Result, Fallback = undefined>(
            getEntity: (discord: RestManager, ...args: { [P in keyof Args]: NoInfer<Args[P]> }) => Awaitable<Entity | null | undefined>,
            result: (value: Entity, ...args: { [P in keyof Args]: NoInfer<Args[P]> }) => Awaitable<Result>,
            fallback: () => Fallback = () => undefined as Fallback
        ): (...args: Args) => Promise<Result | Fallback> => {
            return async (...args) => {
                let entity;
                try {
                    entity = await getEntity(this.#discord, ...args);
                } catch {
                    /* NO-OP */
                }
                if (entity !== undefined && entity !== null)
                    return await result(entity, ...args);
                return fallback();
            };
        };

        return {
            variables: this.#createVariablesProvider(),
            defaultPrefix: this.#defaultPrefix,
            fetch: this.#fetch,
            sleep: this.#sleep,
            generateDumpLink: async options => {
                const response = await this.#dump.create({
                    channelId: toBigInt(options.channelId),
                    content: options.content
                });
                return new URL(response.url);
            },
            getTag: callSafe(name => this.#tags.get(name)),
            assertTagCooldown: scope => {
                throw new Error('Function not implemented.');
            },
            parseInput: (context, input) => {
                throw new Error('Function not implemented.');
            },
            getCustomCommand: callSafe(async (guildId, name) => {
                const command = await this.#guilds.getCommand(guildId, name);
                if (command !== undefined && 'alias' in command)
                    return 'alias';
                return command;
            }),
            getLock: (scope, name) => {
                throw new Error('Function not implemented.');
            },
            addModLog: options => {
                throw new Error('Function not implemented.');
            },
            getPrefix: callSafe(guildId => this.#guilds.getSetting(guildId, 'prefix').then(x => x?.[0])),
            canRequestDomain: domain => Promise.resolve(this.#domains.has(domain)),
            scheduleBBTag: async (context, code, timestamp) => {
                await this.#scheduler.suspend({
                    guildId: context.root.guildId,
                    timestamp: timestamp,
                    version: 5,
                    data: {

                    }
                });
            },
            getUserName: discordGet(
                (d, userId) => d.getUser(userId),
                u => u.username
            ),
            getCategoryChannels: discordGet(
                (d, guildId) => d.getChannels(guildId),
                x => x.filter(c => c.type === ChannelType.GUILD_CATEGORY).map(c => c.id)
            ),
            getChannelCategory: discordGet(
                (d, _, channelId) => d.getChannel(channelId),
                (c, guildId) => c.guildId === guildId ? c.parentId : undefined
            ),
            getMemberPermissions: async (guildId, userId, channelId) => {
                try {
                    const [guild, member, roles, channel] = await Promise.all([
                        this.#discord.getGuild(guildId),
                        this.#discord.getMember(guildId, userId),
                        this.#discord.getRoles(guildId),
                        channelId === undefined ? undefined : this.#discord.getChannel(channelId)
                    ]);

                    if (guild.ownerId === userId)
                        return ownerPerms;

                    const roleMap = new Map(roles.map(r => [r.id, r]));
                    let result = new DiscordPermissions(
                        [guild.id, ...member.roles].map(id => roleMap.get(id))
                            .map(r => BigInt(r?.permissions ?? '0'))
                            .reduce((p, c) => p | c, 0n)
                    );

                    if (result.has('ADMINISTRATOR'))
                        return result;

                    if (channel !== undefined) {
                        if (channel.guildId !== guildId)
                            return DiscordPermissions.NONE;

                        const parentId = channel.parentId ?? undefined;
                        const isThread = channel.threadMetadata !== undefined && parentId !== undefined;
                        const permsChannel = isThread ? await this.#discord.getChannel(parentId) : channel;
                        const memberRoles = new Set(member.roles);
                        type PermissionOverwrite = NonNullable<typeof permsChannel.permissionOverwrites>[number];
                        result = ([
                            o => o.id === guildId,
                            o => memberRoles.has(o.id),
                            o => o.id === userId
                        ] as Array<(overwrite: PermissionOverwrite) => boolean>)
                            .map(f => permsChannel.permissionOverwrites?.filter(f) ?? [])
                            .map(arr => arr.reduce((acc, o) => {
                                acc.allow |= BigInt(o.allow ?? '0');
                                acc.deny |= BigInt(o.deny ?? '0');
                                return acc;
                            }, { allow: 0n, deny: 0n }))
                            .reduce((p, { allow, deny }) => new DiscordPermissions(p.raw & ~deny | allow), result);
                    }

                    if (typeof member.communicationDisabledUntil === 'string' && new Date(member.communicationDisabledUntil).getTime() > Date.now())
                        result = result.and(timeoutAllowed);

                    return result;
                } catch {
                    return DiscordPermissions.NONE;
                }
            },
            createChannel: (guildId, options) => {
                throw new Error('Function not implemented.');
            },
            deleteChannel: options => {
                throw new Error('Function not implemented.');
            },
            editChannel: options => {
                throw new Error('Function not implemented.');
            },
            checkChannelExists: discordGet(
                (d, _, channelId) => d.getChannel(channelId),
                (c, guildId) => c.guildId === guildId,
                () => false
            ),
            findChannel: (guildId, searchText) => {
                throw new Error('Function not implemented.');
            },
            queryChannel: request => {
                throw new Error('Function not implemented.');
            },
            getChannelType: discordGet(
                (d, _, channelId) => d.getChannel(channelId),
                (c, guildId) => c.guildId === guildId ? c.type : undefined
            ),
            isChannelNsfw: discordGet(
                (d, _, channelId) => d.getChannel(channelId),
                (c, guildId) => c.guildId === guildId ? c.nsfw ?? false : undefined
            ),
            getChannelName: discordGet(
                (d, _, channelId) => d.getChannel(channelId),
                (c, guildId) => c.guildId === guildId ? c.name : undefined
            ),
            getChannelPosition: discordGet(
                (d, _, channelId) => d.getChannel(channelId),
                (c, guildId) => c.guildId === guildId ? c.position ?? 'thread' : undefined
            ),
            listChannels: discordGet(
                (d, guildId) => d.getChannels(guildId),
                (x, _, channelId) => (channelId === undefined ? x : x.filter(c => c.parentId === channelId))
                    .map(c => c.id),
                () => []
            ),
            setPermissionOverride: options => {
                throw new Error('Function not implemented.');
            },
            getLastMessageId: discordGet(
                (d, _, channelId) => d.getChannel(channelId),
                (c, guildId) => c.guildId === guildId ? c.lastMessageId ?? null : undefined
            ),
            createEmoji: options => {
                throw new Error('Function not implemented.');
            },
            deleteEmoji: options => {
                throw new Error('Function not implemented.');
            },
            listEmojis: discordGet(
                (d, guildId, roleId) => d.getEmojis(guildId),
                (x, _, roleId) => (roleId === undefined ? x : x.filter(e => e.roles?.includes(roleId) ?? false))
                    .map(x => fromApiEmote(x))
                    .filter(x => x instanceof Emote)
            ),
            getBannedUsers: discordGet(
                (d, guildId) => d.getBans(guildId),
                x => x.map(b => b.user.id)
            ),
            getGuildCreatedTimestamp: discordGet(
                (d, guildId) => d.getGuild(guildId),
                g => snowflakeToTimestamp(g.id)
            ),
            listGuildFeatures: discordGet(
                (d, guildId) => d.getGuild(guildId),
                g => g.features
            ),
            getGuildIcon: discordGet(
                (d, guildId) => d.getGuild(guildId),
                g => {
                    if (g.icon === null)
                        return null;

                    const extension = g.icon.startsWith('a_') ? 'gif' : 'png';
                    return new URL(`https://cdn.discordapp.com/icons/${g.id}/${g.icon}.${extension}?size=512`);
                }
            ),
            listGuildMembers: async (guildId) => {
                const result = [];
                try {
                    let after = undefined;
                    do {
                        const chunk = await this.#discord.getMembers(guildId, { limit: 1000, after });
                        after = chunk.at(-1)!.user.id;
                        result.push(chunk.map(x => x.user.id));
                    } while (result.at(-1)?.length !== 0);
                } catch {
                    /* NO-OP */
                }
                return result.flat();
            },
            getGuildName: discordGet(
                (d, guildId) => d.getGuild(guildId),
                g => g.name
            ),
            getGuildOwnerId: discordGet(
                (d, guildId) => d.getGuild(guildId),
                g => g.ownerId
            ),
            setGuildIcon: options => {
                throw new Error('Function not implemented.');
            },
            getGuildMemberCount: discordGet(
                (d, guildId) => d.getGuild(guildId),
                g => g.memberCount ?? g.approximateMemberCount ?? 0
            ),
            deleteMessage: (channelId, messageId) => {
                throw new Error('Function not implemented.');
            },
            editMessage: options => {
                throw new Error('Function not implemented.');
            },
            getMessageAuthor: discordGet(
                (d, channelId, messageId) => d.getMessage(channelId, messageId),
                m => m.author.id
            ),
            getMessageAttachmentUrls: discordGet(
                (d, channelId, messageId) => d.getMessage(channelId, messageId),
                m => m.attachments.map(a => new URL(a.url))
            ),
            getMessageEditTimestamp: discordGet(
                (d, channelId, messageId) => d.getMessage(channelId, messageId),
                m => fromApiInstant(m.editedTimestamp)
            ),
            getMessageEmbeds: discordGet(
                (d, channelId, messageId) => d.getMessage(channelId, messageId),
                m => m.embeds.map(fromApiEmbed)
            ),
            getMessageReplyTarget: discordGet(
                (d, channelId, messageId) => d.getMessage(channelId, messageId),
                m => m.messageReference?.messageId ?? null
            ),
            getMessageContent: discordGet(
                (d, channelId, messageId) => d.getMessage(channelId, messageId),
                m => m.content
            ),
            getMessageTimestamp: discordGet(
                (d, channelId, messageId) => d.getMessage(channelId, messageId),
                m => snowflakeToTimestamp(m.id)
            ),
            getMessageType: discordGet(
                (d, channelId, messageId) => d.getMessage(channelId, messageId),
                m => m.type
            ),
            canPingEveryone: guildId => {
                throw new Error('Function not implemented.');
            },
            sendMessage: (channelId, payload) => {
                throw new Error('Function not implemented.');
            },
            addMessageReactions: (channelId, messageId, reactions) => {
                throw new Error('Function not implemented.');
            },
            checkMessageExists: discordGet(
                (d, channelId, messageId) => d.getMessage(channelId, messageId),
                // eslint-disable-next-line @typescript-eslint/no-unused-vars
                _ => true,
                () => false
            ),
            listMessageReactionUsers: discordGet(
                (d, channelId, messageId, reaction) => d.getReactions(channelId, messageId, reaction.toApi()),
                x => x.map(u => u.id)
            ),
            listMessageReactions: discordGet(
                (d, channelId, messageId) => d.getMessage(channelId, messageId),
                m => m.reactions?.map(r => r.emoji).map(r => r.id === null ? new Emote(r.name!) : new Emote(r.name!, BigInt(r.id ?? '0'), r.animated ?? false))
            ),
            removeMessageReactionUser: (channelId, messageId, reaction, userId) => {
                throw new Error('Function not implemented.');
            },
            removeMessageReactions: (channelId, messageId) => {
                throw new Error('Function not implemented.');
            },
            streamMessages: (channelIds, timeoutMs) => {
                throw new Error('Function not implemented.');
            },
            streamReactions: (messageIds, timeoutMs) => {
                throw new Error('Function not implemented.');
            },
            executeWebhook: async (webhookId, webhookToken, payload) => {
                try {
                    await this.#discord.executeWebhook(webhookId, webhookToken, {
                        ...payload,
                        embeds: payload.embeds?.map(toApiEmbed)
                    });
                    return apiSuccess;
                } catch (err) {
                    return toApiError(err);
                }
            },
            executeBrainfuck: wrapPromise((code, input) => {
                return this.#brainfuck.execute(code, input).output;
            }),
            compileRegex: wrapPromise((pattern, flags) => {
                if (pattern.length > 2000)
                    return { success: false, cause: 'tooLong' };

                try {
                    const regex = new RegExp(pattern, flags);

                    return {
                        success: true,
                        regex: {
                            match: async text => [...await this.#regex.match(regex, text) ?? []],
                            replace: (text, replaceWith) => this.#regex.replace(regex, text, replaceWith),
                            split: text => this.#regex.split(regex, text),
                            test: text => this.#regex.test(regex, text)
                        }
                    };
                } catch {
                    return { success: false, cause: 'invalid' };
                }
            }),
            addMemberRoles: options => {
                throw new Error('Function not implemented.');
            },
            listMemberRoles: (guildId, userId) => {
                throw new Error('Function not implemented.');
            },
            listGuildRoles: guildId => {
                throw new Error('Function not implemented.');
            },
            getRoleColor: (guildId, roleId) => {
                throw new Error('Function not implemented.');
            },
            createRole: options => {
                throw new Error('Function not implemented.');
            },
            deleteRole: options => {
                throw new Error('Function not implemented.');
            },
            checkRoleExists: (guildId, roleId) => {
                throw new Error('Function not implemented.');
            },
            findRole: (guildId, searchText) => {
                throw new Error('Function not implemented.');
            },
            queryRole: request => {
                throw new Error('Function not implemented.');
            },
            listRoleMembers: (guildId, roleId) => {
                throw new Error('Function not implemented.');
            },
            getRoleName: (guildId, roleId) => {
                throw new Error('Function not implemented.');
            },
            getRolePermissions: (guildId, roleId) => {
                throw new Error('Function not implemented.');
            },
            getRolePosition: (guildId, roleId) => {
                throw new Error('Function not implemented.');
            },
            removeMemberRoles: options => {
                throw new Error('Function not implemented.');
            },
            editRole: options => {
                throw new Error('Function not implemented.');
            },
            setRolePosition: options => {
                throw new Error('Function not implemented.');
            },
            getRoleMemberCount: (guildId, roleId) => {
                throw new Error('Function not implemented.');
            },
            banUser: options => {
                throw new Error('Function not implemented.');
            },
            getDmChannelId: userId => {
                throw new Error('Function not implemented.');
            },
            isUserStaff: (guildId, userId) => {
                throw new Error('Function not implemented.');
            },
            getMemberBoostTimestamp: (guildId, userId) => {
                throw new Error('Function not implemented.');
            },
            kickMember: options => {
                throw new Error('Function not implemented.');
            },
            pardonUser: options => {
                throw new Error('Function not implemented.');
            },
            setMemberTimeout: options => {
                throw new Error('Function not implemented.');
            },
            unbanUser: options => {
                throw new Error('Function not implemented.');
            },
            getMemberActivityName: (guildId, userId) => {
                throw new Error('Function not implemented.');
            },
            getMemberActivityType: (guildId, userId) => {
                throw new Error('Function not implemented.');
            },
            getUserAvatarUrl: userId => {
                throw new Error('Function not implemented.');
            },
            getUserCreatedTimestamp: userId => {
                throw new Error('Function not implemented.');
            },
            checkMemberExists: (guildId, userId) => {
                throw new Error('Function not implemented.');
            },
            checkUserExists: userId => {
                throw new Error('Function not implemented.');
            },
            findMember: (guildId, searchText) => {
                throw new Error('Function not implemented.');
            },
            queryMember: request => {
                throw new Error('Function not implemented.');
            },
            checkUserIsBot: userId => {
                throw new Error('Function not implemented.');
            },
            getMemberJoinTimestamp: (guildId, userId) => {
                throw new Error('Function not implemented.');
            },
            getMemberNickname: (guildId, userId) => {
                throw new Error('Function not implemented.');
            },
            getUserNickname: userId => {
                throw new Error('Function not implemented.');
            },
            setMemberNickname: options => {
                throw new Error('Function not implemented.');
            },
            setMemberRoles: options => {
                throw new Error('Function not implemented.');
            },
            getMemberStatus: (guildId, userId) => {
                throw new Error('Function not implemented.');
            },
            getMemberTimeout: (guildId, userId) => {
                throw new Error('Function not implemented.');
            },
            getUserTimezone: userId => {
                throw new Error('Function not implemented.');
            },
            warnUser: options => {
                throw new Error('Function not implemented.');
            },
            getWarnings: (guildId, userId) => {
                throw new Error('Function not implemented.');
            }
        };
    }

    #createVariablesProvider(): VariablesProvider {
        return new VariablesProvider(
            createTagVariableScopeFactory(
                {
                    get: (scope, name) => this.#variables.get(name, scope),
                    upsert: (scope, entries) => this.#variables.upsert(entries, scope)
                },
                [
                    {
                        name: templates.subtag.variables.server.name,
                        prefix: '_',
                        description: templates.subtag.variables.server.description,
                        bind: ctx => ctx.root.tagVars
                            ? { type: 'GUILD_TAG', guildId: ctx.root.guildId }
                            : { type: 'GUILD_CC', guildId: ctx.root.guildId }
                    },
                    {
                        name: templates.subtag.variables.author.name,
                        prefix: '@',
                        description: templates.subtag.variables.author.description,
                        bind: ctx => ctx.root.authorId === undefined
                            ? { type: 'TEMP', id: randomUUID() }
                            : { type: 'AUTHOR', authorId: ctx.root.authorId }
                    },
                    {
                        name: templates.subtag.variables.global.name,
                        prefix: '*',
                        description: templates.subtag.variables.global.description,
                        bind: () => ({ type: 'GLOBAL' })
                    },
                    {
                        name: templates.subtag.variables.temporary.name,
                        prefix: '~',
                        description: templates.subtag.variables.temporary.description,
                        bind: () => ({ type: 'TEMP', id: randomUUID() })
                    },
                    {
                        name: templates.subtag.variables.local.name,
                        prefix: '',
                        description: templates.subtag.variables.local.description,
                        bind: ctx => !ctx.root.tagVars
                            ? { type: 'LOCAL_CC', guildId: ctx.root.guildId, name: ctx.root.tagName }
                            : { type: 'LOCAL_TAG', name: ctx.root.tagName }
                    }
                ]
            ),
            context => {
                const metadata = this.#metadata.get(context)!;
                const logger = this.#logger;
                return {
                    commitStarted() {
                        const execRunning = metadata.execTimer.running;
                        if (execRunning)
                            metadata.execTimer.end();
                        metadata.dbTimer.resume();
                        return {
                            [Symbol.dispose]: memoize(() => {
                                metadata.dbTimer.end();
                                if (execRunning)
                                    metadata.execTimer.resume();
                            })
                        };
                    },
                    commitBatch(size, scope) {
                        logger.bbtag('Committing', size, 'objects to the', scope.prefix, 'pool.');
                        const start = performance.now();
                        return {
                            [Symbol.dispose]: memoize(() => {
                                metadata.dbCommitted += size;
                                const elapsed = performance.now() - start;
                                logger[elapsed > 3000 ? 'info' : 'bbtag']('Commited', size, 'objects to the', scope.prefix, 'pool in', elapsed, 'ms.');
                            })
                        };
                    },
                    getFailed(error, varName, scope) {
                        logger.error(error, { varName, scope: scope.scope });
                    }
                };
            }
        );
    }
}

function toBigInt(value: string): bigint {
    return BigInt(value);
}

const ownerPerms = DiscordPermissions.NONE.inverse().normalize();
const timeoutAllowed = new DiscordPermissions('VIEW_CHANNEL', 'READ_MESSAGE_HISTORY');

const discordEpoch = Temporal.Instant.from('2015-01-01T00:00:00Z');
function snowflakeToTimestamp(snowflake: string): Temporal.Instant {
    return Temporal.Instant.fromEpochNanoseconds(
        (BigInt(snowflake) >> 22n) * 1_000_000n
        + discordEpoch.epochNanoseconds
    );
}

function wrapPromise<This, Args extends unknown[], Result>(fn: (this: This, ...args: Args) => Result): (this: This, ...args: Args) => Promise<Result> {
    return function (...args) {
        try {
            return Promise.resolve(fn.apply(this, args));
        } catch (error) {
            // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
            return Promise.reject(error);
        }
    };
}

type ToApiEmbed<T> = { [P in keyof T]: P extends 'timestamp' ? [T[P]] extends [Temporal.Instant | infer R] ? R | string : T[P] : T[P] };
function toApiEmbed<T>(embed: T): ToApiEmbed<T>;
function toApiEmbed<T>(embed: T): T {
    if (typeof embed !== 'object' || embed === null || !('timestamp' in embed) || !(embed.timestamp instanceof Temporal.Instant))
        return { ...embed };

    return {
        ...embed,
        timestamp: embed.timestamp.toString()
    };
}

type FromApiEmbed<T> = { [P in keyof T]: P extends 'timestamp' ? [T[P]] extends [string | infer R] ? R | Temporal.Instant : T[P] : T[P] };
function fromApiEmbed<T>(embed: T): FromApiEmbed<T>;
function fromApiEmbed<T>(embed: T): T {
    if (typeof embed !== 'object' || embed === null || !('timestamp' in embed) || typeof embed.timestamp !== 'string')
        return { ...embed };

    return {
        ...embed,
        timestamp: Temporal.Instant.from(embed.timestamp)
    };
}

function toApiInstant<T>(value: T): [T] extends [Temporal.Instant | infer R] ? R | string : T;
function toApiInstant<T>(value: T): T | string {
    return value instanceof Temporal.Instant ? value.toString() : value;
}

function fromApiInstant<T>(value: T): [T] extends [string | infer R] ? R | Temporal.Instant : T;
function fromApiInstant<T>(value: T): T | Temporal.Instant {
    return typeof value === 'string' ? Temporal.Instant.from(value) : value;
}

type ApiEmote = {
    name: string;
}
function fromApiEmote<T>(emote: T): [T] extends [ApiEmote | infer R] ? R | Emote : T
function fromApiEmote<T>(emote: T): T | Emote {
    if (typeof emote !== 'object' || emote === null)
        return emote;

    if (!('name' in emote) || typeof emote.name !== 'string')
        return emote;

    if (!('id' in emote) || typeof emote.id !== 'string' || !/^\d+$/.test(emote.id))
        return new Emote(emote.name);

    if (!('animated' in emote) || typeof emote.animated !== 'boolean')
        return new Emote(emote.name, BigInt(emote.id));

    return new Emote(emote.name, BigInt(emote.id), emote.animated);
}

const apiError = Object.freeze({ success: false, reason: undefined }) satisfies ApiResult;
const apiSuccess = Object.freeze({ success: true }) satisfies ApiResult;
function toApiError(error: unknown): Extract<ApiResult, { success: false; }>;
function toApiError<T extends object>(error: unknown, extra: T): Extract<ApiResult<null, Exclude<T, keyof typeof apiError>>, { success: false; }>;
function toApiError<T extends object>(error: unknown, extra?: T): Extract<ApiResult, { success: false; }> {
    return {
        ...extra,
        success: false,
        // eslint-disable-next-line @typescript-eslint/no-base-to-string
        reason: error instanceof Error ? error.message : error === undefined || error === null ? undefined : String(error)
    };
}

function callSafe<Args extends readonly unknown[], Ok>(fn: (...args: Args) => Awaitable<Ok>, onError?: (err: unknown, ...args: Args) => Awaitable<undefined>): (...args: Args) => Promise<Ok | undefined>
function callSafe<Args extends readonly unknown[], Ok, Err>(fn: (...args: Args) => Awaitable<Ok>, onError: (err: unknown, ...args: Args) => Awaitable<Err>): (...args: Args) => Promise<Ok | Err>
function callSafe<Args extends readonly unknown[], Ok>(fn: (...args: Args) => Awaitable<Ok>, onError: (err: unknown, ...args: Args) => Awaitable<unknown> = () => undefined): (...args: Args) => Promise<unknown> {
    return async (...args) => {
        try {
            return await fn(...args);
        } catch (err) {
            return await onError(err, ...args);
        }
    };
}
