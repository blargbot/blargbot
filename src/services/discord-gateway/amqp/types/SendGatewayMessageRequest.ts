import { Codec } from '@blargbot/codec';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const GatewayMessageRequest = Codec.strictObject({
    shardId: Codec.number,
    totalShards: Codec.number,
    groupId: Codec.string,
    op: Codec.string,
    d: Codec.unknown()
});
export type GatewayMessageRequest = Codec.Infer<typeof GatewayMessageRequest>;
