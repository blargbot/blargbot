import { Codec } from '@blargbot/codec';
import type { DiscordUpdatePresence } from '@discordeno/types';
import { ActivityTypes, PresenceStatus } from '@discordeno/types';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const SetDiscordPresenceMessage = Codec.object({
    afk: Codec.boolean,
    since: Codec.number.nullable(),
    status: Codec.enum(Object.keys(PresenceStatus).filter(v => v !== 'offline')),
    activities: Codec.object({
        name: Codec.string,
        type: Codec.enum(Object.values(ActivityTypes).filter(v => typeof v === 'number')),
        url: Codec.string.nullable().optional(),
        state: Codec.string.nullable().optional()
    }).array()
}) satisfies Codec<DiscordUpdatePresence>;
export type SetDiscordPresenceMessage = Codec.Infer<typeof SetDiscordPresenceMessage>;
