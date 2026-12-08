import type { DiscordUnavailableGuild } from '@discordeno/types';

import type { DiscordCacheRepository } from '../DiscordCacheRepository.js';

export async function handleGuildDelete(d: DiscordUnavailableGuild, cache: DiscordCacheRepository): Promise<void> {
    if (d.unavailable !== true)
        await cache.deleteGuild(BigInt(d.id));
}
