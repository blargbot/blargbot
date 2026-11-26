import { amqpJsonCodec } from '@blargbot/amqp';
import z from 'zod';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const SwitchDiscordShardsMessage = amqpJsonCodec(z.strictObject({
    groupId: z.string()
}));
export type SwitchDiscordShardsMessage = z.infer<typeof SwitchDiscordShardsMessage>;
