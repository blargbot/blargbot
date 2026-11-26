import { amqpJsonCodec } from '@blargbot/amqp';
import z from 'zod';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const KillWorkerRequest = amqpJsonCodec(z.strictObject({
    workerId: z.string()
}));
export type KillWorkerRequest = z.infer<typeof KillWorkerRequest>;
