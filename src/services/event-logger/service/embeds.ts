import type { IFormatter } from '@blargbot/formatting';
import type { BigString, DiscordEmbed, DiscordEmbedAuthor, DiscordEmbedField } from '@discordeno/types';

import { templates } from './text.js';

export interface EmbedUserInfo {
    userId: bigint;
    avatarUrl: string;
    displayName: string;
}

const fields = templates.embed.field;
export const embeds = {
    nameChanged(f, user: EmbedUserInfo, old: string, moderator: BigString | undefined | null, reason: string | undefined | null) {
        return {
            title: f.format(templates.events.nameUpdated),
            color: 0xd8af1a,
            author: author(user),
            fields: [
                {
                    name: f.format(fields.oldName.name),
                    value: f.format(fields.oldName.value({ name: old })),
                    inline: true
                },
                {
                    name: f.format(fields.newName.name),
                    value: f.format(fields.newName.value({ name: user.displayName })),
                    inline: true
                },
                ...moderatorAndReason(f, user, moderator, reason)
            ],
            timestamp: Temporal.Now.instant().toString()
        };
    },
    avatarChanged(f, user: EmbedUserInfo, old: string, moderator: BigString | undefined | null, reason: string | undefined | null) {
        return {
            title: f.format(templates.events.avatarUpdated),
            color: 0xd8af1a,
            author: author(user),
            description: f.format(templates.embed.description.avatarUpdated),
            image: { url: user.avatarUrl },
            thumbnail: { url: old },
            fields: moderatorAndReason(f, user, moderator, reason),
            timestamp: Temporal.Now.instant().toString()
        };
    },
    timeoutChanged(f, user: EmbedUserInfo, until: Temporal.Instant | undefined | null, moderator: BigString | undefined | null, reason: string | undefined | null) {
        return {
            title: until instanceof Temporal.Instant
                ? f.format(templates.events.timeoutAdded)
                : f.format(templates.events.timeoutRemoved),
            color: 0xe69138,
            author: author(user),
            fields: until instanceof Temporal.Instant
                ? [
                    {
                        name: f.format(fields.until.name),
                        value: f.format(fields.until.value({ time: until })),
                        inline: true
                    },
                    ...moderatorAndReason(f, user, moderator, reason)
                ]
                : moderatorAndReason(f, user, moderator, reason),
            timestamp: Temporal.Now.instant().toString()
        };
    },
    memberJoined(f, user: EmbedUserInfo, timestamp: Temporal.Instant) {
        return {
            title: f.format(templates.events.joined),
            color: 0x1ad8bc,
            author: author(user),
            fields: [
                {
                    name: f.format(fields.created.name),
                    value: f.format(fields.created.value({ time: timestamp })),
                    inline: true
                }
            ],
            timestamp: Temporal.Now.instant().toString()
        };
    },
    memberLeft(f, user: EmbedUserInfo) {
        return {
            title: f.format(templates.events.left),
            color: 0xd8761a,
            author: author(user),
            timestamp: Temporal.Now.instant().toString()
        };
    },
    userBanned(f, user: EmbedUserInfo, moderator: BigString | undefined | null, reason: string | undefined | null) {
        return {
            title: f.format(templates.events.banned),
            color: 0xcc0c1c,
            author: author(user),
            fields: moderatorAndReason(f, user, moderator, reason),
            timestamp: Temporal.Now.instant().toString()
        };

    },
    userUnbanned(f, user: EmbedUserInfo, moderator: BigString | undefined | null, reason: string | undefined | null) {
        return {
            title: f.format(templates.events.unbanned),
            color: 0x79add1,
            author: author(user),
            fields: moderatorAndReason(f, user, moderator, reason),
            timestamp: Temporal.Now.instant().toString()
        };
    },
    userKicked(f, user: EmbedUserInfo, moderator: BigString | undefined | null, reason: string | undefined | null) {
        return {
            title: f.format(templates.events.kicked),
            color: 0xcc0c1c,
            author: author(user),
            fields: moderatorAndReason(f, user, moderator, reason),
            timestamp: Temporal.Now.instant().toString()
        };

    },
    roleAdded(f, user: EmbedUserInfo, roleId: bigint, moderator: BigString | undefined | null, reason: string | undefined | null) {
        return {
            title: f.format(templates.events.roleAdded),
            color: 0,
            author: author(user),
            fields: [
                {
                    name: f.format(fields.role.name),
                    value: f.format(fields.role.value({ roleId }))
                },
                ...moderatorAndReason(f, user, moderator, reason)
            ],
            timestamp: Temporal.Now.instant().toString()
        };
    },
    roleRemoved(f, user: EmbedUserInfo, roleId: bigint, moderator: BigString | undefined | null, reason: string | undefined | null) {
        return {
            title: f.format(templates.events.roleRemoved),
            color: 0,
            author: author(user),
            fields: [
                {
                    name: f.format(fields.role.name),
                    value: f.format(fields.role.value({ roleId }))
                },
                ...moderatorAndReason(f, user, moderator, reason)
            ],
            timestamp: Temporal.Now.instant().toString()
        };
    },
    messageUpdated(f, user: EmbedUserInfo, channelId: bigint, messageId: bigint, oldContent: string | undefined | null, newContent: string) {
        const oldName = fields.content.name.old;
        const newName = fields.content.name.new;
        const value = fields.content.value;

        let oldField;
        switch (oldContent) {
            case undefined:
            case null:
                oldField = {
                    name: f.format(oldName.unavailable),
                    value: f.format(value.unavailable)
                };
                break;
            case '':
                oldField = {
                    name: f.format(oldName.empty),
                    value: f.format(value.empty)
                };
                break;
            default:
                oldField = {
                    name: f.format(oldName.default),
                    value: f.format(value.default({ content: oldContent }))
                };
                break;
        }
        let newField;
        switch (newContent) {
            case '':
                newField = {
                    name: f.format(newName.empty),
                    value: f.format(value.empty)
                };
                break;
            default:
                newField = {
                    name: f.format(newName.default),
                    value: f.format(value.default({ content: newContent }))
                };
                break;
        }

        return {
            title: f.format(templates.events.messageUpdated),
            color: 0x771daf,
            author: author(user),
            fields: [
                {
                    name: f.format(fields.message.name),
                    value: f.format(fields.message.value({ messageId })),
                    inline: true
                },
                {
                    name: f.format(fields.channel.name),
                    value: f.format(fields.channel.value({ channelIds: [channelId] })),
                    inline: true
                },
                oldField,
                newField
            ],
            timestamp: Temporal.Now.instant().toString()
        };
    },
    messageDeleted(f, user: EmbedUserInfo, channelId: bigint, messageId: bigint, content: string | undefined | null, moderator: BigString | undefined | null, reason: string | undefined | null) {
        const oldName = fields.content.name.current;
        const value = fields.content.value;

        let oldField;
        switch (content) {
            case undefined:
            case null:
                oldField = {
                    name: f.format(oldName.unavailable),
                    value: f.format(value.unavailable)
                };
                break;
            case '':
                oldField = {
                    name: f.format(oldName.empty),
                    value: f.format(value.empty)
                };
                break;
            default:
                oldField = {
                    name: f.format(oldName.default),
                    value: f.format(value.default({ content }))
                };
                break;
        }

        return {
            title: f.format(templates.events.messageDeleted),
            color: 0xaf1d1d,
            author: author(user),
            fields: [
                {
                    name: f.format(fields.message.name),
                    value: f.format(fields.message.value({ messageId })),
                    inline: true
                },
                {
                    name: f.format(fields.channel.name),
                    value: f.format(fields.channel.value({ channelIds: [channelId] })),
                    inline: true
                },
                oldField,
                ...moderatorAndReason(f, user, moderator, reason)
            ],
            timestamp: Temporal.Now.instant().toString()
        };
    },
    messageBulkDelete(f, channelId: bigint, messageCount: number, moderator: BigString | undefined | null, reason: string | undefined | null) {
        return {
            title: f.format(templates.events.messageDeleted),
            color: 0xaf1d1d,
            description: f.format(templates.embed.description.bulkDelete),
            fields: [
                {
                    name: f.format(fields.count.name),
                    value: f.format(fields.count.value({ count: messageCount })),
                    inline: true
                },
                {
                    name: f.format(fields.channel.name),
                    value: f.format(fields.channel.value({ channelIds: [channelId] })),
                    inline: true
                },
                ...moderatorAndReason(f, null, moderator, reason)
            ],
            timestamp: Temporal.Now.instant().toString()
        };
    }
} satisfies Record<string, (formatter: IFormatter, ...args: never) => DiscordEmbed>;

function author(user: EmbedUserInfo): DiscordEmbedAuthor {
    return {
        name: user.displayName,
        icon_url: user.avatarUrl,
        url: `https://discord.com/users/${user.userId}`
    };
}
function moderatorAndReason(f: IFormatter, author: EmbedUserInfo | null, moderator: BigString | undefined | null, reason: string | undefined | null): DiscordEmbedField[] {
    moderator ??= undefined;
    reason ??= undefined;
    if (typeof moderator === 'string')
        moderator = BigInt(moderator);

    if (moderator === author?.userId && reason === undefined)
        return [];

    return [
        ...moderator !== undefined ? [{
            name: f.format(fields.moderator.name),
            value: f.format(fields.moderator.value({ userId: BigInt(moderator) })),
            inline: true
        }] : [],
        ...reason !== undefined ? [{
            name: f.format(fields.reason.name),
            value: f.format(fields.reason.value({ reason })),
            inline: true
        }] : []
    ];
}
