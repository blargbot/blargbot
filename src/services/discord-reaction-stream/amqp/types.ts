/* eslint-disable @typescript-eslint/naming-convention */
/* eslint-disable no-useless-assignment */
import { amqpJsonCodec } from '@blargbot/amqp';
import Emote from '@blargbot/discord-emote';
import type { DiscordMessageReactionAdd } from '@discordeno/types';
import z from 'zod';

export interface StreamReactionsRequest extends z.infer<typeof StreamReactionsRequest> { };
export const StreamReactionsRequest = amqpJsonCodec(z.strictObject({
    messageIds: z.bigint().array().nonempty(),
    userIds: z.bigint().array().optional(),
    reactions: z.codec(
        z.object({
            name: z.string(),
            id: z.bigint().optional(),
            animated: z.boolean().optional()
        }),
        z.instanceof(Emote),
        {
            encode(value) {
                return {
                    name: value.name,
                    id: value.id,
                    animated: value.animated
                };
            },
            decode(value) {
                return new Emote(value.name, value.id, value.animated);
            }
        }
    ).array().optional()
}));

export interface StreamReactionsItem extends z.infer<typeof StreamReactionsItem> { }
export const StreamReactionsItem = amqpJsonCodec(
    z.custom<DiscordMessageReactionAdd>(() => true)
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        .refine(v => typeof v === 'object' && v !== null)
);
