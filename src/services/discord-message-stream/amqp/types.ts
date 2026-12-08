/* eslint-disable @typescript-eslint/naming-convention */
/* eslint-disable no-useless-assignment */
import { Codec } from '@blargbot/codec';
import type { DiscordMessage, DiscordMessageCreateExtra } from '@discordeno/types';

export interface StreamMessagesRequest extends Codec.Infer<typeof StreamMessagesRequest> { };
export const StreamMessagesRequest = Codec.strictObject({
    channelIds: Codec.uint64.array(),
    authorIds: Codec.uint64.array().optional()
});

export interface StreamMessagesItem extends Codec.Infer<typeof StreamMessagesItem> { }
export const StreamMessagesItem = Codec.unknown()
    .transform<DiscordMessage & DiscordMessageCreateExtra>({
        test: v => typeof v === 'object' && v !== null,
        encode: v => v,
        decode: v => v as DiscordMessage & DiscordMessageCreateExtra
    });
