import { Codec } from '@blargbot/codec';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const ShardInfoRequest = Codec.strictObject({
    shardId: Codec.uint32,
    totalShards: Codec.uint32
});
export type ShardInfoRequest = Codec.Infer<typeof ShardInfoRequest>;

// eslint-disable-next-line @typescript-eslint/naming-convention
export const ShardInfoResponse = Codec.strictObject({
    ping: Codec.number,
    guildCount: Codec.number
});
export type ShardInfoResponse = Codec.Infer<typeof ShardInfoResponse>;
