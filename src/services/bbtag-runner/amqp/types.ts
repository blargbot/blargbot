/* eslint-disable @typescript-eslint/naming-convention */
/* eslint-disable no-useless-assignment */
import { amqpJsonCodec } from '@blargbot/amqp';
import z from 'zod';

export interface ExecuteBBTagRequest extends z.infer<typeof ExecuteBBTagRequest> { }
export const ExecuteBBTagRequest = amqpJsonCodec(z.strictObject({
    guildId: z.bigint().optional(),
    channelId: z.bigint(),
    userId: z.bigint(),
    messageId: z.bigint().optional(),
    authorId: z.bigint().optional(),
    authorizerId: z.bigint().optional(),
    tagName: z.string(),
    tagVars: z.boolean(),
    cooldownMs: z.number().nonnegative(),
    prefix: z.string().optional(),
    source: z.string(),
    isCC: z.boolean(),
    canPing: z.boolean(),
    flagDefinitions: z.object({
        flag: z.literal('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('')),
        word: z.string()
    }).array(),
    input: z.string().or(z.string().array()),
    runtimeTier: z.literal(['unlimited', 'elevated', 'standard', 'reduced', 'strict']),
    silent: z.boolean()
}));
