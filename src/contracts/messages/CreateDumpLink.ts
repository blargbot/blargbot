import z from 'zod';

import { amqpJsonCodec } from '../util.js';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const CreateDumpLinkRequest = amqpJsonCodec(z.strictObject({
    channelId: z.bigint(),
    content: z.string()
}));
export type CreateDumpLinkRequest = z.infer<typeof CreateDumpLinkRequest>;

// eslint-disable-next-line @typescript-eslint/naming-convention
export const CreateDumpLinkResponse = amqpJsonCodec(z.strictObject({
    url: z.url()
}));
export type CreateDumpLinkResponse = z.infer<typeof CreateDumpLinkResponse>;
