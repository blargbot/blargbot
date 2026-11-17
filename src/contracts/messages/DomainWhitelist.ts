import z from 'zod';

import { amqpJsonCodec } from '../util.js';
import { EmptyMessage } from './EmptyMessage.js';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const GetDomainWhitelistRequest = EmptyMessage;
export type GetDomainWhitelistRequest = z.infer<typeof GetDomainWhitelistRequest>;

// eslint-disable-next-line @typescript-eslint/naming-convention
export const DomainWhitelist = amqpJsonCodec(z.strictObject({
    version: z.number(),
    domains: z.string().array()
}));
export type DomainWhitelist = z.infer<typeof DomainWhitelist>;
