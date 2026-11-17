import z from 'zod';

import { amqpJsonCodec } from '../util.js';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const SwitchDiscordShardsMessage = amqpJsonCodec(z.strictObject({
    groupId: z.string()
}));
export type SwitchDiscordShardsMessage = z.infer<typeof SwitchDiscordShardsMessage>;
