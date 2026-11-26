import { amqpJsonCodec } from '@blargbot/amqp';
import z from 'zod';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const DiscordGatewayRequest = amqpJsonCodec(z.strictObject({
    op: z.number(),
    d: z.unknown().nullable(),
    shardId: z.number(),
    totalShards: z.number()
}));
export type DiscordGatewayRequest = z.infer<typeof DiscordGatewayRequest>;
