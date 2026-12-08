import type { DiscordChangeEvent } from '@blargbot/discord-change-detector-amqp';
import type { DiscordGuildMemberUpdate } from '@discordeno/types';

import type { DiscordCacheRepository } from '../DiscordCacheRepository.js';
import { upsertMembers } from './upsertGuildMembers.js';

export async function* handleGuildMemberUpdate(d: DiscordGuildMemberUpdate, cache: DiscordCacheRepository): AsyncGenerator<DiscordChangeEvent, void, void> {
    await using transaction = await cache.edit();
    const guildId = BigInt(d.guild_id);
    await transaction.lockGuild(guildId);
    yield* await upsertMembers(transaction, guildId, [d]);
    await transaction.commit();
}
