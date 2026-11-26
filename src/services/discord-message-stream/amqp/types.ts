/* eslint-disable @typescript-eslint/naming-convention */
/* eslint-disable no-useless-assignment */
import { amqpJsonCodec } from '@blargbot/amqp';
import type { DiscordMessage, DiscordMessageCreateExtra } from '@discordeno/types';
import z from 'zod';

export interface StreamMessagesRequest extends z.infer<typeof StreamMessagesRequest> { };
export const StreamMessagesRequest = amqpJsonCodec(z.strictObject({
    channelIds: z.bigint().array().nonempty(),
    authorIds: z.bigint().array().optional()
}));

export interface StreamMessagesItem extends z.infer<typeof StreamMessagesItem> { }
export const StreamMessagesItem = amqpJsonCodec(
    z.custom<DiscordMessage & DiscordMessageCreateExtra>(() => true)
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        .refine(v => typeof v === 'object' && v !== null)
);
