import { Codec } from '@blargbot/codec';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const ClusterStats = Codec.strictObject({
    clusterId: Codec.string,
    timestamp: Codec.number,
    activeGroupId: Codec.string.optional(),
    shards: Codec.strictObject({
        shardId: Codec.uint32,
        totalShards: Codec.uint32,
        groupIds: Codec.string.array(),
        latency: Codec.number.optional(),
        lastAck: Codec.number.optional(),
        lastBeat: Codec.number.optional(),
        interval: Codec.number,
        guilds: Codec.number,
        unavailableGuilds: Codec.number,
        state: Codec.enum([
            'Connected',
            'Connecting',
            'Disconnected',
            'Unidentified',
            'Identifying',
            'Resuming',
            'Offline'
        ])
    }).array()
});
export type ClusterStats = Codec.Infer<typeof ClusterStats>
