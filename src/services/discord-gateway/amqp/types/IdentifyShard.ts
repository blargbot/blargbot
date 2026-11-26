import { amqpJsonCodec } from '@blargbot/amqp';
import z from 'zod';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const IdentifyShardRequest = amqpJsonCodec(z.strictObject({
    shardId: z.number(),
    totalShards: z.number(),
    groupId: z.string(),
    intents: z.number(),
    token: z.string(),
    url: z.url(),
    version: z.number()
}));
export type IdentifyShardRequest = z.infer<typeof IdentifyShardRequest>;

// eslint-disable-next-line @typescript-eslint/naming-convention
export const IdentifyShardResponse = amqpJsonCodec(z.strictObject({
    error: z.string().optional()
}));
export type IdentifyShardResponse = z.infer<typeof IdentifyShardResponse>;
