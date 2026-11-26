import { amqpJsonCodec } from '@blargbot/amqp';
import z from 'zod';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const PermitShardIdentifyRequest = amqpJsonCodec(z.strictObject({
    shardId: z.number(),
    totalShards: z.number()
}));
export type PermitShardIdentifyRequest = z.infer<typeof PermitShardIdentifyRequest>;

// eslint-disable-next-line @typescript-eslint/naming-convention
export const PermitShardIdentifyResponse = amqpJsonCodec(z.strictObject({
    error: z.string().optional()
}));
export type PermitShardIdentifyResponse = z.infer<typeof PermitShardIdentifyResponse>;
