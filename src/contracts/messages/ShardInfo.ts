import z from 'zod';

import { amqpJsonCodec } from '../util.js';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const ShardInfoRequest = amqpJsonCodec(z.strictObject({
    shardId: z.number(),
    totalShards: z.number()
}));
export type ShardInfoRequest = z.infer<typeof ShardInfoRequest>;

// eslint-disable-next-line @typescript-eslint/naming-convention
export const ShardInfoResponse = amqpJsonCodec(z.strictObject({
    ping: z.number(),
    guildCount: z.number()
}));
export type ShardInfoResponse = z.infer<typeof ShardInfoResponse>;
