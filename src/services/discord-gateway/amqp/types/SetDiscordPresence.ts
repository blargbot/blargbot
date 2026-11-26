import { amqpJsonCodec } from '@blargbot/amqp';
import { ActivityTypes, PresenceStatus } from '@discordeno/types';
import z from 'zod';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const SetDiscordPresenceMessage = amqpJsonCodec(z.strictObject({
    afk: z.boolean(),
    since: z.number().nullable(),
    status: z.enum(Object.keys(PresenceStatus)).exclude(['offline']),
    activities: z.strictObject({
        name: z.string(),
        type: z.enum(ActivityTypes),
        url: z.string().nullable().optional(),
        state: z.string().nullable().optional()
    }).array()
}));
export type SetDiscordPresenceMessage = z.infer<typeof SetDiscordPresenceMessage>;
