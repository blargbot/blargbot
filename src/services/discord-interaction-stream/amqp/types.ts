/* eslint-disable @typescript-eslint/naming-convention */
/* eslint-disable no-useless-assignment */
import { amqpJsonCodec } from '@blargbot/amqp';
import type { DiscordInteraction } from '@discordeno/types';
import { InteractionTypes, MessageComponentTypes } from '@discordeno/types';
import z from 'zod';

export type StreamInteractionsRequest = z.infer<typeof StreamInteractionsRequest>;
export const StreamInteractionsRequest = amqpJsonCodec(z.strictObject({
    guildIds: z.bigint().array().optional(),
    channelIds: z.bigint().array().optional(),
    userIds: z.bigint().array().optional(),
    messageIds: z.bigint().array().optional(),
    types: z.literal(
        Object.values(InteractionTypes)
            .filter(v => typeof v === 'number')
    ).array().optional(),
    commandId: z.bigint().array().optional(),
    customId: z.string().array().optional(),
    componentType: z.literal(
        Object.values(MessageComponentTypes)
            .filter(v => typeof v === 'number')
    ).array().optional()
}));

export interface StreamInteractionsItem extends z.infer<typeof StreamInteractionsItem> { }
export const StreamInteractionsItem = amqpJsonCodec(
    z.custom<DiscordInteraction>(() => true)
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        .refine(v => typeof v === 'object' && v !== null)
);
