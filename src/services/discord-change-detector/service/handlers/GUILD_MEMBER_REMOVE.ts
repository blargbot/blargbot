import type { DiscordGuildMemberRemove } from '@discordeno/types';

import type { DiscordCacheRepository } from '../DiscordCacheRepository.js';

export async function handleGuildMemberRemove(d: DiscordGuildMemberRemove, cache: DiscordCacheRepository): Promise<void> {
    await using transaction = await cache.edit();
    const guildId = BigInt(d.guild_id);
    await transaction.lockGuild(guildId);
    await transaction.deleteMembers(guildId, [BigInt(d.user.id)]);
    await transaction.commit();
}
