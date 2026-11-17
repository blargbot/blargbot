import type { AmqpChannel } from '../AmqpChannel.js';
import { ClusterStats } from '../messages/ClusterStats.js';
import { DiscordGatewayRequest } from '../messages/DiscordGatewayRequest.js';
import { EmptyMessage } from '../messages/EmptyMessage.js';
import { IdentifyShardRequest, IdentifyShardResponse } from '../messages/IdentifyShard.js';
import { KillWorkerRequest } from '../messages/KillWorkerRequest.js';
import { PermitShardIdentifyRequest, PermitShardIdentifyResponse } from '../messages/PermitShardIdentify.js';
import { SetDiscordPresenceMessage } from '../messages/SetDiscordPresence.js';
import { SwitchDiscordShardsMessage } from '../messages/SwitchDiscordShards.js';
import { inferReturnType } from '../util.js';
import { amqpChannelHelper } from './channelMethods.js';

export const getDiscordGatewayOrchestrationChannel = inferReturnType(async (channel: AmqpChannel, clusterId: string) => {
    const exchange = await channel.getExchange('discord-cluster', 'direct');
    const x = amqpChannelHelper.onExchange(channel, exchange);
    return amqpChannelHelper.merge(
        x.defineNotification({
            routingKey: 'set-presence',
            bindPattern: 'set-presence',
            send: 'setPresence',
            handle: 'handleSetPresence',
            encoder: SetDiscordPresenceMessage
        }),
        x.defineNotification({
            routingKey: 'kill-worker',
            bindPattern: 'kill-worker',
            send: 'killWorker',
            handle: 'handleKillWorker',
            encoder: KillWorkerRequest
        }),
        x.defineNotification({
            routingKey: 'prune-shards',
            bindPattern: 'prune-shards',
            send: 'pruneShards',
            handle: 'handlePruneShards',
            encoder: EmptyMessage
        }),
        x.defineWorkerNotification({
            workerId: clusterId,
            routingKey: 'send-gateway-event',
            bindPattern: 'send-gateway-event',
            send: 'sendToGateway',
            handle: 'handleSendToGateway',
            encoder: DiscordGatewayRequest
        }),
        x.defineNotification({
            routingKey: 'switch-shards',
            bindPattern: 'switch-shards',
            send: 'switchShards',
            handle: 'handleSwitchShards',
            encoder: SwitchDiscordShardsMessage
        }),
        x.defineNotification({
            routingKey: 'cluster-stats',
            bindPattern: 'cluster-stats',
            send: 'postStats',
            handle: 'handleStats',
            encoder: ClusterStats
        }),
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
    );
});
export interface DiscordGatewayOrchestrationChannel extends Awaited<ReturnType<typeof getDiscordGatewayOrchestrationChannel>> { }
