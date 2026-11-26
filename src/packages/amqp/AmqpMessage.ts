import type { MessageProperties } from 'amqplib';
import z from 'zod';

import { cleanType } from './util.js';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const BufferEncoding = cleanType(z.enum(Object.keys({
    ascii: 'ascii',
    utf8: 'utf8',
    'utf-8': 'utf-8',
    utf16le: 'utf16le',
    'utf-16le': 'utf-16le',
    ucs2: 'ucs2',
    'ucs-2': 'ucs-2',
    base64: 'base64',
    base64url: 'base64url',
    latin1: 'latin1',
    binary: 'binary',
    hex: 'hex'
} satisfies { [P in NodeJS.BufferEncoding]: P })));
export type BufferEncoding = z.infer<typeof BufferEncoding>;

// eslint-disable-next-line @typescript-eslint/naming-convention
export const AmqpMessage = cleanType(z.object({
    content: z.instanceof(Uint8Array<ArrayBuffer>),
    properties: z.object({
        contentType: z.string().optional().catch(undefined),
        contentEncoding: z.union([
            z.undefined(),
            BufferEncoding
        ]).optional().catch(undefined)
    })
}));
export type AmqpMessage = z.infer<typeof AmqpMessage>

export type AmqpTable = { [x: string]: AmqpValue; };
export type AmqpValue = boolean | number | string | Buffer | Date | null | AmqpValue[] | AmqpTable;
// eslint-disable-next-line @typescript-eslint/naming-convention
export const AmqpTable: z.ZodType<AmqpTable> = z.record(z.string(), z.lazy(() => AmqpValue));
// eslint-disable-next-line @typescript-eslint/naming-convention
export const AmqpValue: z.ZodType<AmqpValue> = z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.instanceof(Buffer),
    z.date(),
    z.null(),
    z.lazy(() => AmqpValue).array(),
    AmqpTable
]);

const output = z.compile(z.object({
    contentType: z.string().optional().catch(undefined),
    contentEncoding: BufferEncoding.optional().catch(undefined),
    replyTo: z.string().optional().catch(undefined),
    correlationId: z.string().optional().catch(undefined),
    headers: AmqpTable.optional().catch(undefined),
    deliveryMode: z.literal([1, 2]).optional().catch(undefined),
    priority: z.number().optional(),
    expiration: z.number().optional().catch(undefined),
    messageId: z.string().optional().catch(undefined),
    timestamp: z.number().optional().catch(undefined),
    type: z.string().optional().catch(undefined),
    userId: z.string().optional().catch(undefined),
    appId: z.string().optional().catch(undefined),
    clusterId: z.string().optional().catch(undefined)
} satisfies { [P in keyof MessageProperties]: unknown }));
const input = z.compile(z.object<MessageProperties>({
    contentType: z.any(),
    contentEncoding: z.any(),
    headers: z.any(),
    deliveryMode: z.any(),
    priority: z.any(),
    correlationId: z.any(),
    replyTo: z.any(),
    expiration: z.any(),
    messageId: z.any(),
    timestamp: z.any(),
    type: z.any(),
    userId: z.any(),
    appId: z.any(),
    clusterId: z.any()
}));

// eslint-disable-next-line @typescript-eslint/naming-convention
export const AmqpMessageProperties = cleanType(z.compile(z.codec(
    input,
    output,
    {
        encode(value) {
            return input.parse(value);
        },
        decode(value) {
            return output.parse(value);
        }
    }
)));
export type AmqpMessageProperties = z.infer<typeof AmqpMessageProperties>;
