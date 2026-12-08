import type { DiscordGuildRoleDelete } from '@discordeno/types';

import type { DiscordCacheRepository } from '../DiscordCacheRepository.js';

export async function handleRoleDelete(d: DiscordGuildRoleDelete, cache: DiscordCacheRepository): Promise<void> {
    await using transaction = await cache.edit();
    const guildId = BigInt(d.guild_id);
    await transaction.lockGuild(guildId);
    await transaction.deleteRole(guildId, BigInt(d.role_id));
    await transaction.commit();
}
