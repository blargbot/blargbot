import type { DiscordGuildRoleUpdate } from '@discordeno/types';

import type { DiscordCacheRepository } from '../DiscordCacheRepository.js';

export async function handleRoleUpdate(d: DiscordGuildRoleUpdate, cache: DiscordCacheRepository): Promise<void> {
    await using transaction = await cache.edit();
    const guildId = BigInt(d.guild_id);
    await transaction.lockGuild(guildId);
    await transaction.upsertRole(guildId, {
        id: BigInt(d.role.id),
        name: d.role.name
    });
    await transaction.commit();
}
