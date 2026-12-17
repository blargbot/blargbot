import type { IFormatter } from '@blargbot/formatting';
import type { DiscordEmbed, DiscordEmbedAuthor, DiscordEmbedField } from '@discordeno/types';
import type { Attributes } from 'sequelize';

import type { GuildMember } from './db/DataModel.js';
import { templates } from './text.js';

export type EmbedUserInfo = Pick<Attributes<GuildMember>, 'userId' | 'effectiveAvatar' | 'effectiveDisplayName'>

const fields = templates.embed.field;
export const embeds = {
    nameChanged(f, user: EmbedUserInfo, old: string, moderator: bigint | null, reason: string | null) {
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
                    value: f.format(fields.newName.value({ name: user.effectiveDisplayName })),
                    inline: true
                },
                ...moderatorAndReason(f, moderator, reason)
            ],
            timestamp: Temporal.Now.instant().toString()
        };
    },
    avatarChanged(f, user: EmbedUserInfo, old: string, moderator: bigint | null, reason: string | null) {
        return {
            title: f.format(templates.events.avatarUpdated),
            color: 0xd8af1a,
            author: author(user),
            description: f.format(templates.embed.description.avatarUpdated),
            image: { url: user.effectiveAvatar },
            thumbnail: { url: old },
            fields: moderatorAndReason(f, moderator, reason),
            timestamp: Temporal.Now.instant().toString()
        };
    },
    timeoutChanged(f, user: EmbedUserInfo, until: Temporal.Instant | null, moderator: bigint | null, reason: string | null) {
        return {
            title: until === null
                ? f.format(templates.events.timeoutRemoved)
                : f.format(templates.events.timeoutAdded),
            color: 0xe69138,
            author: author(user),
            fields: until === null ? [] : [
                {
                    name: f.format(fields.until.name),
                    value: f.format(fields.until.value({ time: until })),
                    inline: true
                },
                ...moderatorAndReason(f, moderator, reason)
            ],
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
    userBanned(f, user: EmbedUserInfo, moderator: bigint | null, reason: string | null) {
        return {
            title: f.format(templates.events.banned),
            color: 0xcc0c1c,
            author: author(user),
            fields: moderatorAndReason(f, moderator, reason),
            timestamp: Temporal.Now.instant().toString()
        };

    },
    userUnbanned(f, user: EmbedUserInfo, moderator: bigint | null, reason: string | null) {
        return {
            title: f.format(templates.events.unbanned),
            color: 0x79add1,
            author: author(user),
            fields: moderatorAndReason(f, moderator, reason),
            timestamp: Temporal.Now.instant().toString()
        };
    },
    roleAdded(f, user: EmbedUserInfo, roleId: bigint, moderator: bigint | null, reason: string | null) {
        return {
            title: f.format(templates.events.roleAdded),
            color: 0,
            author: author(user),
            fields: [
                {
                    name: f.format(fields.role.name),
                    value: f.format(fields.role.value({ roleId }))
                },
                ...moderatorAndReason(f, moderator, reason)
            ],
            timestamp: Temporal.Now.instant().toString()
        };
    },
    roleRemoved(f, user: EmbedUserInfo, roleId: bigint, moderator: bigint | null, reason: string | null) {
        return {
            title: f.format(templates.events.roleRemoved),
            color: 0,
            author: author(user),
            fields: [
                {
                    name: f.format(fields.role.name),
                    value: f.format(fields.role.value({ roleId }))
                },
                ...moderatorAndReason(f, moderator, reason)
            ],
            timestamp: Temporal.Now.instant().toString()
        };
    },
    messageUpdated(f, user: EmbedUserInfo, channelId: bigint, messageId: bigint, oldContent: string | null, newContent: string) {
        const oldName = fields.content.name.old;
        const newName = fields.content.name.new;
        const value = fields.content.value;

        let oldField;
        switch (oldContent) {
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
    messageDeleted(f, user: EmbedUserInfo, channelId: bigint, messageId: bigint, content: string | null) {
        const oldName = fields.content.name.current;
        const value = fields.content.value;

        let oldField;
        switch (content) {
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
                oldField
            ],
            timestamp: Temporal.Now.instant().toString()
        };
    }
} satisfies Record<string, (formatter: IFormatter, ...args: never) => DiscordEmbed>;

function author(user: EmbedUserInfo): DiscordEmbedAuthor {
    return {
        name: user.effectiveDisplayName,
        icon_url: user.effectiveAvatar,
        url: `https://discord.com/users/${user.userId}`
    };
}
function moderatorAndReason(f: IFormatter, moderator: bigint | null, reason: string | null): DiscordEmbedField[] {
    return [
        ...moderator !== null ? [{
            name: f.format(fields.moderator.name),
            value: f.format(fields.moderator.value({ userId: moderator }))
        }] : [],
        ...reason !== null ? [{
            name: f.format(fields.reason.name),
            value: f.format(fields.reason.value({ reason }))
        }] : []
    ];
}
