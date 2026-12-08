import type { DiscordGuildRoleCreate } from '@discordeno/types';

import type { DiscordCacheRepository } from '../DiscordCacheRepository.js';

export async function handleRoleCreate(d: DiscordGuildRoleCreate, cache: DiscordCacheRepository): Promise<void> {
    await using transaction = await cache.edit();
    const guildId = BigInt(d.guild_id);
    await transaction.lockGuild(guildId);
    await transaction.upsertRole(guildId, {
        id: BigInt(d.role.id),
        name: d.role.name
    });
    await transaction.commit();
}
