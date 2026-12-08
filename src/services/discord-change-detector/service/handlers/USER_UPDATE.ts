import type { DiscordChangeEvent } from '@blargbot/discord-change-detector-amqp';
import type { DiscordUser } from '@discordeno/types';

import type { DiscordCacheRepository } from '../DiscordCacheRepository.js';

export async function* handleUserUpdate(d: DiscordUser, cache: DiscordCacheRepository): AsyncGenerator<DiscordChangeEvent> {
    await using transaction = await cache.edit();
    const userId = BigInt(d.id);
    await transaction.lockUsers();
    const changes = await transaction.upsertUsers([{
        id: userId,
        username: d.username,
        avatar: d.avatar,
        displayName: d.global_name
    }]);
    const change = changes.at(-1);
    if (change?.old !== undefined) {
        const guilds = await cache.getGuildsPerUser([userId]);
        for (const guildId of guilds.get(userId) ?? []) {
            yield {
                event: 'user-changed',
                guildId,
                userId,
                oldValue: {
                    avatar: change.old.avatar,
                    displayName: change.old.displayName,
                    username: change.old.username
                },
                newValue: {
                    avatar: change.new.avatar,
                    displayName: change.new.displayName,
                    username: change.new.username
                }
            };
        }
    }
    await transaction.commit();
}
