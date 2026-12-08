import type { Amqp } from '@blargbot/amqp';
import { combinePipelines, definePipeline } from '@blargbot/amqp';
import { Codec } from '@blargbot/codec';

import { ClusterStats, DiscordGatewayRequest, IdentifyShardRequest, IdentifyShardResponse, PermitShardIdentifyRequest, PermitShardIdentifyResponse, SetDiscordPresenceMessage, SwitchDiscordShardsMessage } from './types.js';

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function getDiscordGatewayOrchestrationChannel(amqp: Amqp) {
    const name = 'discord-gateway-orchestration';
    const channel = amqp.createConfirmChannel();

    const permitIdentify = definePipeline(name, PermitShardIdentifyRequest)
        .filteredBy(['permit-identify'])
        .withReply(PermitShardIdentifyResponse)
        .build(channel);
    const requestIdentify = definePipeline(name, IdentifyShardRequest)
        .filteredBy<string>(id => ['request-identify', id])
        .withReply(IdentifyShardResponse)
        .build(channel);
    const setPresence = definePipeline(name, SetDiscordPresenceMessage)
        .filteredBy(['set-presence'])
        .build(channel);
    const killWorker = definePipeline(name, Codec.void)
        .filteredBy<string>(id => ['kill-worker', id])
        .build(channel);
    const pruneShards = definePipeline(name, Codec.void)
        .filteredBy(['prune-shards'])
        .build(channel);
    const switchShards = definePipeline(name, SwitchDiscordShardsMessage)
        .filteredBy(['switch-shards'])
        .build(channel);
    const clusterStats = definePipeline(name, ClusterStats)
        .filteredBy(['cluster-stats'])
        .build(channel);
    const sendGatewayEvent = definePipeline(name, DiscordGatewayRequest)
        .filteredBy<string>(id => ['send-gateway-event', id])
        .build(channel);

    return combinePipelines({
        permitIdentify,
        requestIdentify,
        setPresence,
        killWorker,
        pruneShards,
        switchShards,
        clusterStats,
        sendGatewayEvent
    }, channel);
};
export interface DiscordGatewayOrchestrationChannel extends Awaited<ReturnType<typeof getDiscordGatewayOrchestrationChannel>> { }
