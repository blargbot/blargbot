/* eslint-disable @typescript-eslint/naming-convention */
/* eslint-disable no-useless-assignment */
import { Codec } from '@blargbot/codec';

export interface ExecuteBBTagRequest extends Codec.Infer<typeof ExecuteBBTagRequest> { }
export const ExecuteBBTagRequest = Codec.strictObject({
    bbtag: Codec.string,
    guildId: Codec.uint64.optional(),
    channelId: Codec.uint64,
    userId: Codec.uint64,
    messageId: Codec.uint64.optional(),
    authorId: Codec.uint64.optional(),
    authorizerId: Codec.uint64.optional(),
    tagName: Codec.string,
    tagVars: Codec.boolean,
    cooldownMs: Codec.number,
    prefix: Codec.string.optional(),
    source: Codec.string,
    isCC: Codec.boolean,
    canPing: Codec.boolean,
    flagDefinitions: Codec.strictObject({
        flag: Codec.enum('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('')),
        word: Codec.string
    }).readonlyArray(),
    input: Codec.union([Codec.string, Codec.string.array()]),
    runtimeTier: Codec.enum(['unlimited', 'elevated', 'standard', 'reduced', 'strict']),
    silent: Codec.boolean,
    debugUserId: Codec.uint64.optional()
});
