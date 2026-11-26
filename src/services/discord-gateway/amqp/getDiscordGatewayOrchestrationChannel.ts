import type { AmqpChannel } from '@blargbot/amqp';
import { amqpChannelHelper, EmptyMessage, inferReturnType } from '@blargbot/amqp';

import { ClusterStats, DiscordGatewayRequest, IdentifyShardRequest, IdentifyShardResponse, KillWorkerRequest, PermitShardIdentifyRequest, PermitShardIdentifyResponse, SetDiscordPresenceMessage, SwitchDiscordShardsMessage } from './types.js';

export const getDiscordGatewayOrchestrationChannel = inferReturnType((channel: AmqpChannel, clusterId: string) => {
    const x = amqpChannelHelper.onExchange(channel, 'discord-gateway-cluster', 'direct');
    return {
        ...x.defineNotification({
            routingKey: 'set-presence',
            bindPattern: 'set-presence',
            send: 'setPresence',
            handle: 'handleSetPresence',
            encoder: SetDiscordPresenceMessage
        }),
        ...x.defineNotification({
            routingKey: 'kill-worker',
            bindPattern: 'kill-worker',
            send: 'killWorker',
            handle: 'handleKillWorker',
            encoder: KillWorkerRequest
        }),
        ...x.defineNotification({
            routingKey: 'prune-shards',
            bindPattern: 'prune-shards',
            send: 'pruneShards',
            handle: 'handlePruneShards',
            encoder: EmptyMessage
        }),
        ...x.defineWorkerNotification({
            workerId: clusterId,
            routingKey: 'send-gateway-event',
            bindPattern: 'send-gateway-event',
            send: 'sendToGateway',
            handle: 'handleSendToGateway',
            encoder: DiscordGatewayRequest
        }),
        ...x.defineNotification({
            routingKey: 'switch-shards',
            bindPattern: 'switch-shards',
            send: 'switchShards',
            handle: 'handleSwitchShards',
            encoder: SwitchDiscordShardsMessage
        }),
        ...x.defineNotification({
            routingKey: 'cluster-stats',
            bindPattern: 'cluster-stats',
            send: 'postStats',
            handle: 'handleStats',
            encoder: ClusterStats
        }),
        ...amqpChannelHelper.merge(
            x.defineRequest({
                routingKey: 'permit-identify',
                bindPattern: 'permit-identify',
                send: 'permitIdentify',
                handle: 'handlePermitIdentify',
                requestEncoder: PermitShardIdentifyRequest,
                responseEncoder: PermitShardIdentifyResponse
            }),
            x.defineWorkerRequest({
                workerId: clusterId,
                routingKey: 'request-identify',
                bindPattern: 'request-identify',
                send: 'identifyShard',
                handle: 'handleIdentifyShard',
                requestEncoder: IdentifyShardRequest,
                responseEncoder: IdentifyShardResponse
            })
        )
    };
});
export interface DiscordGatewayOrchestrationChannel extends Awaited<ReturnType<typeof getDiscordGatewayOrchestrationChannel>> { }
