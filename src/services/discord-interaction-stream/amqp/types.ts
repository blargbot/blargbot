/* eslint-disable @typescript-eslint/naming-convention */
/* eslint-disable no-useless-assignment */
import { Codec } from '@blargbot/codec';
import type { DiscordInteraction } from '@discordeno/types';
import { InteractionTypes, MessageComponentTypes } from '@discordeno/types';

export type StreamInteractionsRequest = Codec.Infer<typeof StreamInteractionsRequest>;
export const StreamInteractionsRequest = Codec.strictObject({
    guildIds: Codec.uint64.array().optional(),
    channelIds: Codec.uint64.array().optional(),
    userIds: Codec.uint64.array().optional(),
    messageIds: Codec.uint64.array().optional(),
    types: Codec.enum(
        Object.values(InteractionTypes).filter(v => typeof v === 'number')
    ).array().optional(),
    commandId: Codec.uint64.array().optional(),
    customId: Codec.string.array().optional(),
    componentType: Codec.enum(
        Object.values(MessageComponentTypes).filter(v => typeof v === 'number')
    ).array().optional()
});

export interface StreamInteractionsItem extends Codec.Infer<typeof StreamInteractionsItem> { }
export const StreamInteractionsItem = Codec.unknown()
    .transform<DiscordInteraction>({
        test: v => typeof v === 'object' && v !== null,
        encode: v => v,
        decode: v => v as DiscordInteraction
    });
