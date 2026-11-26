import { amqpJsonCodec } from '@blargbot/amqp';
import z from 'zod';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const GatewayMessageRequest = amqpJsonCodec(z.strictObject({
    shardId: z.number(),
    totalShards: z.number(),
    groupId: z.string(),
    op: z.string(),
    d: z.unknown()
}));
export type GatewayMessageRequest = z.infer<typeof GatewayMessageRequest>;
