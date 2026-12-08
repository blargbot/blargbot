/* eslint-disable @typescript-eslint/naming-convention */
/* eslint-disable no-useless-assignment */
import { Codec } from '@blargbot/codec';
import Emote from '@blargbot/discord-emote';
import type { DiscordMessageReactionAdd } from '@discordeno/types';

const emoteCodec = Codec.strictObject({
    name: Codec.string,
    id: Codec.uint64.optional(),
    animated: Codec.boolean.optional()
});

export interface StreamReactionsRequest extends Codec.Infer<typeof StreamReactionsRequest> { };
export const StreamReactionsRequest = Codec.strictObject({
    messageIds: Codec.uint64.array(),
    userIds: Codec.uint64.array().optional(),
    reactions: emoteCodec.transform<Emote>({
        test: v => v instanceof Emote,
        encode: v => ({ name: v.name, id: v.id, animated: v.animated }),
        decode: v => new Emote(v.name, v.id, v.animated)
    }).array().optional()
});

export interface StreamReactionsItem extends Codec.Infer<typeof StreamReactionsItem> { }
export const StreamReactionsItem = Codec.unknown()
    .transform<DiscordMessageReactionAdd>({
        test: v => typeof v === 'object' && v !== null,
        encode: v => v,
        decode: v => v as DiscordMessageReactionAdd
    });
