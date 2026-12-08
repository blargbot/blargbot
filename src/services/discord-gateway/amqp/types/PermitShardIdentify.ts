import { Codec } from '@blargbot/codec';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const PermitShardIdentifyRequest = Codec.strictObject({
    shardId: Codec.uint32,
    totalShards: Codec.uint32
});
export type PermitShardIdentifyRequest = Codec.Infer<typeof PermitShardIdentifyRequest>;

// eslint-disable-next-line @typescript-eslint/naming-convention
export const PermitShardIdentifyResponse = Codec.strictObject({
    error: Codec.string.optional()
});
export type PermitShardIdentifyResponse = Codec.Infer<typeof PermitShardIdentifyResponse>;
