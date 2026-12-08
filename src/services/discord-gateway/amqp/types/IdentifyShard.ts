import { Codec } from '@blargbot/codec';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const IdentifyShardRequest = Codec.strictObject({
    shardId: Codec.uint32,
    totalShards: Codec.uint32,
    groupId: Codec.string,
    intents: Codec.uint32,
    token: Codec.string,
    url: Codec.string,
    version: Codec.uint32
});
export type IdentifyShardRequest = Codec.Infer<typeof IdentifyShardRequest>;

// eslint-disable-next-line @typescript-eslint/naming-convention
export const IdentifyShardResponse = Codec.strictObject({
    error: Codec.string.optional()
});
export type IdentifyShardResponse = Codec.Infer<typeof IdentifyShardResponse>;
