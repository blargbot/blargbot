/* eslint-disable @typescript-eslint/naming-convention */
/* eslint-disable no-useless-assignment */
import { amqpJsonCodec } from '@blargbot/amqp';
import z from 'zod';

export interface EditDomainWhitelistNotification extends z.infer<typeof EditDomainWhitelistNotification> { }
export const EditDomainWhitelistNotification = amqpJsonCodec(z.strictObject({
    type: z.enum(['ALLOW', 'DENY']),
    domains: z.array(z.string())
}));

export interface SyncDomainWhitelistNotification extends z.infer<typeof SyncDomainWhitelistNotification> { }
export const SyncDomainWhitelistNotification = amqpJsonCodec(z.strictObject({
    version: z.number(),
    domains: z.array(z.string())
}));
