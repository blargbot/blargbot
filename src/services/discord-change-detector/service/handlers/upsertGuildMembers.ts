import type { DiscordChangeEvent } from '@blargbot/discord-change-detector-amqp';
import type { DiscordGuildMemberUpdate } from '@discordeno/types';

import type { CacheTransaction } from '../DiscordCacheRepository.js';

type MemberUpsert = Pick<DiscordGuildMemberUpdate, 'user'>
    & Partial<Pick<DiscordGuildMemberUpdate, 'avatar' | 'nick' | 'communication_disabled_until'>>
export async function upsertMembers(transaction: CacheTransaction, guildId: bigint, members: MemberUpsert[]): Promise<DiscordChangeEvent[]> {
    const memberChanges = await transaction.upsertMembers(guildId, members.map(m => ({
        userId: BigInt(m.user.id),
        avatar: m.avatar,
        displayName: m.nick,
        timedOutUntil: typeof m.communication_disabled_until === 'string'
            ? Temporal.Instant.from(m.communication_disabled_until)
            : m.communication_disabled_until
    })));
    return memberChanges.map(({ old, new: $new }) => old === undefined ? undefined : {
        event: 'guild-member-changed' as const,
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
    }).filter(x => x !== undefined);
}
