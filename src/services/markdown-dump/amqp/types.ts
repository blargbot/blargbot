/* eslint-disable no-useless-assignment */
/* eslint-disable @typescript-eslint/naming-convention */

import { amqpJsonCodec } from '@blargbot/amqp';
import z from 'zod';

export const CreateMarkdownDumpResponse = amqpJsonCodec(z.strictObject({
    id: z.bigint(),
    url: z.url()
}));

export interface DumpData extends z.infer<typeof DumpData> { }
export const DumpData = z.strictObject({
    content: z.string().optional(),
    embeds: z.object({
        type: z.string().optional(),
        url: z.string().optional(),
        title: z.string().optional(),
        description: z.string().optional(),
        color: z.number().optional(),
        timestamp: z.instanceof(Temporal.Instant).optional(),
        author: z.object({
            proxy_icon_url: z.string().optional(),
            icon_url: z.string().optional(),
            url: z.string().optional(),
            name: z.string()
        }).optional(),
        fields: z.object({
            name: z.string(),
            value: z.string()
        }).array().optional(),
        thumbnail: z.object({
            proxy_url: z.string().optional(),
            url: z.string().optional()
        }).optional(),
        image: z.object({
            proxy_url: z.string().optional(),
            url: z.string().optional()
        }).optional(),
        footer: z.object({
            proxy_icon_url: z.string().optional(),
            icon_url: z.string().optional(),
            text: z.string()
        }).optional()
    }).array().optional()
});

export interface CreateMarkdownDumpRequest extends z.infer<typeof CreateMarkdownDumpRequest> { }
export const CreateMarkdownDumpRequest = amqpJsonCodec(z.intersection(
    DumpData,
    z.strictObject({
        channelId: z.bigint(),
        duration: z.instanceof(Temporal.Duration).optional()
    })
));

export interface GetDumpMarkdownRequest extends z.infer<typeof GetDumpMarkdownRequest> { }
export const GetDumpMarkdownRequest = amqpJsonCodec(z.strictObject({
    id: z.bigint()
}));

export interface DumpEntry extends z.infer<typeof DumpEntry> { }
export const DumpEntry = z.intersection(
    DumpData,
    z.strictObject({
        id: z.bigint(),
        channelId: z.bigint(),
        expiry: z.instanceof(Temporal.Duration)
    })
);

export type GetDumpMarkdownResponse = z.infer<typeof GetDumpMarkdownResponse>;
export const GetDumpMarkdownResponse = amqpJsonCodec(z.union([
    z.null(),
    DumpEntry
]));
