/* eslint-disable no-useless-assignment */
/* eslint-disable @typescript-eslint/naming-convention */

import { Codec } from '@blargbot/codec';

const guildMemberSlice = Codec.object({
    displayName: Codec.string.nullable(),
    avatar: Codec.string.nullable(),
    timedOutUntil: Codec.temporal.instant.nullable()
});

const userSlice = Codec.object({
    username: Codec.string,
    displayName: Codec.string.nullable(),
    avatar: Codec.string.nullable()
});
export interface UserUpdated extends Codec.Infer<typeof UserUpdated> { }
export const UserUpdated = Codec.strictObject({
    userId: Codec.uint64,
    guildId: Codec.uint64,
    oldValue: userSlice,
    newValue: userSlice
});
export interface GuildMemberUpdated extends Codec.Infer<typeof GuildMemberUpdated> { }
export const GuildMemberUpdated = Codec.strictObject({
    userId: Codec.uint64,
    guildId: Codec.uint64,
    oldValue: guildMemberSlice,
    newValue: guildMemberSlice
});

export interface GuildMemberRolesChanged extends Codec.Infer<typeof GuildMemberRolesChanged> { }
export const GuildMemberRolesChanged = Codec.strictObject({
    userId: Codec.uint64,
    guildId: Codec.uint64,
    roles: Codec.object({
        mode: Codec.enum(['added', 'removed', 'unchanged']),
        roleId: Codec.uint64
    }).array()
});

export type DiscordChangeEvent = Codec.Infer<typeof DiscordChangeEvent>;
export const DiscordChangeEvent = Codec.taggedUnion('event', {
    'user-changed': UserUpdated,
    'guild-member-changed': GuildMemberUpdated,
    'guild-member-roles-changed': GuildMemberRolesChanged
});
