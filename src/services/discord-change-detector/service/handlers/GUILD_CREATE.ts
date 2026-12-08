import type { DiscordChangeEvent } from '@blargbot/discord-change-detector-amqp';
import type { GatewayDispatchData } from '@blargbot/discord-gateway';

import type { DiscordCacheRepository } from '../DiscordCacheRepository.js';

export async function* handleGuildCreate(d: GatewayDispatchData['GUILD_CREATE'], store: DiscordCacheRepository): AsyncGenerator<DiscordChangeEvent, void, void> {
    await using transaction = await store.edit();
    const guildId = BigInt(d.id);
    if (!('name' in d)) {
        await transaction.upsertGuild({ id: guildId, name: null });
        await transaction.commit();
        return;
    }

    await transaction.lockGuild(guildId);
    await transaction.lockUsers();
    await transaction.upsertGuild({ id: guildId, name: d.name });
    await transaction.setRoles(guildId, d.roles.map(r => ({
        id: BigInt(r.id),
        name: r.name
    })));
    const userChanges = await transaction.upsertUsers(d.members.map(m => ({
        id: BigInt(m.user.id),
        username: m.user.username,
        displayName: m.user.global_name,
        avatar: m.user.avatar,
        bot: m.user.bot === true
    })));
    const method = d.member_count === d.members.length ? 'setMembers' : 'upsertMembers';
    const memberChanges = await transaction[method](guildId, d.members.map(m => ({
        userId: BigInt(m.user.id),
        avatar: m.avatar ?? null,
        displayName: m.nick ?? null,
        timedOutUntil: typeof m.communication_disabled_until === 'string'
            ? Temporal.Instant.from(m.communication_disabled_until)
            : null
    })));

    const memberRoleChanges = await transaction.setMembersRoles(guildId, d.members.map(m => ({
        userId: BigInt(m.user.id),
        roleIds: m.roles.map(BigInt)
    })));

    await transaction.commit();
    const userToGuild = await store.getGuildsPerUser(userChanges.map(u => u.new.id));
    for (const { old, new: $new } of userChanges) {
        if (old === undefined)
            continue;

        const e = {
            event: 'user-changed' as const,
            userId: $new.id,
            oldValue: {
                avatar: old.avatar,
                displayName: old.displayName,
                username: old.username
            },
            newValue: {
                avatar: $new.avatar,
                displayName: $new.displayName,
                username: $new.username
            }
        };
        for (const guildId of userToGuild.get($new.id) ?? []) {
            yield { ...e, guildId };
        }
    }
    for (const { old, new: $new } of memberChanges) {
        if (old === undefined || $new === undefined)
            continue;

        yield {
            event: 'guild-member-changed',
            guildId,
            userId: $new.userId,
            oldValue: {
                avatar: old.avatar,
                displayName: old.displayName,
                timedOutUntil: old.timedOutUntil
            },
            newValue: {
                avatar: $new.avatar,
                displayName: $new.displayName,
                timedOutUntil: $new.timedOutUntil
            }
        };
    }
    for (const entry of memberRoleChanges) {
        yield {
            event: 'guild-member-roles-changed',
            guildId,
            userId: entry.userId,
            roles: [
                ...entry.addedRoles.map(roleId => ({ mode: 'added' as const, roleId })),
                ...entry.removedRoles.map(roleId => ({ mode: 'removed' as const, roleId })),
                ...entry.unchangedRoles.map(roleId => ({ mode: 'unchanged' as const, roleId }))
            ]
        };
    }
}
