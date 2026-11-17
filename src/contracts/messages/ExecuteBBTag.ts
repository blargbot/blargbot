import z from 'zod';

import { amqpJsonCodec } from '../util.js';

const location = z.strictObject({
    index: z.number(),
    line: z.number(),
    column: z.number()
});

// eslint-disable-next-line @typescript-eslint/naming-convention
export const ExecuteBBTagRequest = amqpJsonCodec(z.strictObject({
    authorizerId: z.bigint(),
    guildId: z.bigint(),
    channelId: z.bigint(),
    messageId: z.bigint(),
    userId: z.bigint(),
    authorId: z.bigint().optional(),
    prefix: z.string().optional(),
    cooldown: z.number(),
    tagVars: z.boolean(),
    tagName: z.string(),
    input: z.string(),
    flags: z.strictObject({
        flag: z.enum('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('')),
        word: z.string()
    }).array(),
    mode: z.enum([
        'custom-command',
        'public-tag',
        'imported-tag',
        'general-auto-response',
        'everything-auto-response',
        'greeting',
        'interval',
        'roleme',
        'censor'
    ])
}));
export type ExecuteBBTagRequest = z.infer<typeof ExecuteBBTagRequest>;

// eslint-disable-next-line @typescript-eslint/naming-convention
export const ExecuteBBTagResponse = amqpJsonCodec(z.strictObject({
    durationMs: z.number(),
    database: z.strictObject({
        durationMs: z.number(),
        saved: z.number(),
        values: z.record(z.string(), z.json())
    }),
    imported: z.string().array(),
    debug: z.strictObject({
        message: z.string(),
        start: location,
        end: location
    }).array(),
    errors: z.strictObject({
        message: z.string(),
        details: z.string().optional(),
        start: location,
        end: location
    }),
    subtags: z.record(
        z.string(),
        z.strictObject({
            count: z.number(),
            totalMs: z.number(),
            averageMs: z.number()
        })
    )
}));
export type ExecuteBBTagResponse = z.infer<typeof ExecuteBBTagResponse>;

// eslint-disable-next-line @typescript-eslint/naming-convention
export const SuspendBBTagMessage = amqpJsonCodec(z.strictObject({
    guildId: z.string(),
    version: z.number(),
    data: z.unknown(),
    timestamp: z.instanceof(Temporal.Instant)
}));
export type SuspendBBTagMessage = z.infer<typeof SuspendBBTagMessage>;

// eslint-disable-next-line @typescript-eslint/naming-convention
export const ResumeBBTagMessage = amqpJsonCodec(z.strictObject({
    guildId: z.string(),
    version: z.number(),
    data: z.unknown()
}));
export type ResumeBBTagMessage = z.infer<typeof ResumeBBTagMessage>;
