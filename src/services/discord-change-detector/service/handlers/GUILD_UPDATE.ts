import type { DiscordGuild } from '@discordeno/types';

import type { DiscordCacheRepository } from '../DiscordCacheRepository.js';

export async function handleGuildUpdate(d: DiscordGuild, cache: DiscordCacheRepository): Promise<void> {
    await using transaction = await cache.edit();
    const guildId = BigInt(d.id);
    await transaction.lockGuild(guildId);
    await transaction.upsertGuild({
        id: guildId,
        name: d.name
    });
    await transaction.commit();
}
