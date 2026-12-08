import type { DiscordChangeEvent } from '@blargbot/discord-change-detector-amqp';
import type { DiscordGuildMembersChunk } from '@discordeno/types';

import type { DiscordCacheRepository } from '../DiscordCacheRepository.js';
import { upsertMembers } from './upsertGuildMembers.js';

export async function* handleGuildMembersChunk(d: DiscordGuildMembersChunk, cache: DiscordCacheRepository): AsyncGenerator<DiscordChangeEvent, void, void> {
    await using transaction = await cache.edit();
    const guildId = BigInt(d.guild_id);
    await transaction.lockGuild(guildId);
    yield* await upsertMembers(transaction, guildId, d.members);
    await transaction.commit();
}
