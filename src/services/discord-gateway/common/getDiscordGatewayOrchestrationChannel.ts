import type { AmqpConnection, AmqpConsumerOptions, AmqpNotificationMethodOptions, AmqpRequestMethodOptions } from '@blargbot/amqp';
import { AmqpNotificationMethod, AmqpRequestMethod } from '@blargbot/amqp';
import { Codec } from '@blargbot/codec';

import { ClusterStats, DiscordGatewayRequest, IdentifyShardRequest, IdentifyShardResponse, PermitShardIdentifyRequest, PermitShardIdentifyResponse, SetDiscordPresenceMessage, SwitchDiscordShardsMessage } from './types.js';

export interface DiscordGatewayOrchestrationChannel extends AsyncDisposable {
    readonly setPresence: AmqpNotificationMethod<SetDiscordPresenceMessage>;
    readonly pruneShards: AmqpNotificationMethod<void>;
    readonly switchShards: AmqpNotificationMethod<SwitchDiscordShardsMessage>;
    readonly clusterStats: AmqpNotificationMethod<ClusterStats>;
    readonly permitIdentify: AmqpRequestMethod<PermitShardIdentifyRequest, PermitShardIdentifyResponse>;
    readonly killWorker: AmqpNotificationMethod<void, [workerId: string], [workerId: string]>;
    readonly sendEvent: AmqpNotificationMethod<DiscordGatewayRequest, [workerId: string], [workerId: string]>;
    readonly requestIdentify: AmqpRequestMethod<IdentifyShardRequest, IdentifyShardResponse, [workerId: string], [workerId: string]>;
}

export function getDiscordGatewayOrchestrationChannel(amqp: AmqpConnection): DiscordGatewayOrchestrationChannel {
    const stack = new AsyncDisposableStack();
    const setPresence = stack.use(new AmqpNotificationMethod(amqp, topology.notification(SetDiscordPresenceMessage, 'set-presence')));
    const pruneShards = stack.use(new AmqpNotificationMethod(amqp, topology.notification(Codec.void, 'prune-shards')));
    const switchShards = stack.use(new AmqpNotificationMethod(amqp, topology.notification(SwitchDiscordShardsMessage, 'switch-shards')));
    const clusterStats = stack.use(new AmqpNotificationMethod(amqp, topology.notification(ClusterStats, 'cluster-stats')));
    const killWorker = stack.use(new AmqpNotificationMethod(amqp, topology.keyedNotification(Codec.void, 'kill-worker')));
    const sendEvent = stack.use(new AmqpNotificationMethod(amqp, topology.keyedNotification(DiscordGatewayRequest, 'send-gateway-event')));

    const permitIdentify = stack.use(new AmqpRequestMethod(amqp, topology.request(PermitShardIdentifyRequest, PermitShardIdentifyResponse, 'permit-identify')));
    const requestIdentify = stack.use(new AmqpRequestMethod(amqp, topology.keyedRequest(IdentifyShardRequest, IdentifyShardResponse, 'permit-identify')));

    return {
        setPresence,
        pruneShards,
        switchShards,
        clusterStats,
        permitIdentify,
        killWorker,
        sendEvent,
        requestIdentify,
        async [Symbol.asyncDispose]() {
            await stack.disposeAsync();
        }
    };
};

type ExchangeOptions = NonNullable<AmqpConsumerOptions['exchanges']>[number]
const topology = {
    ephemeral: { autoDelete: true, exclusive: true } satisfies AmqpConsumerOptions['queueOptions'],
    exchange: {
        exchange: 'discord-gateway-orchestration',
        type: 'direct',
        durable: true
    } satisfies ExchangeOptions,
    notification: <T>(codec: Codec<T>, routingKey: string): AmqpNotificationMethodOptions<T> => ({
        codec: codec,
        publisher: {
            exchanges: [topology.exchange]
        },
        envelope: () => ({
            exchange: topology.exchange.exchange,
            routingKey: routingKey
        }),
        consumer: () => ({
            queueOptions: topology.ephemeral,
            exchanges: [topology.exchange],
            queueBindings: [{
                exchange: topology.exchange.exchange,
                routingKey: routingKey
            }]
        })
    }),
    keyedNotification: <T>(codec: Codec<T>, routingKey: string): AmqpNotificationMethodOptions<T, [workerId: string], [workerId: string]> => ({
        codec: codec,
        publisher: {
            exchanges: [topology.exchange]
        },
        envelope: k => ({
            exchange: topology.exchange.exchange,
            routingKey: `${routingKey}.${k}`
        }),
        consumer: k => ({
            queueOptions: topology.ephemeral,
            exchanges: [topology.exchange],
            queueBindings: [{
                exchange: topology.exchange.exchange,
                routingKey: `${routingKey}.${k}`
            }]
        })
    }),
    request: <Req, Res>(request: Codec<Req>, response: Codec<Res>, routingKey: string): AmqpRequestMethodOptions<Req, Res> => ({
        request,
        response,
        rpc: {
            exchanges: [topology.exchange]
        },
        envelope: () => ({
            exchange: topology.exchange.exchange,
            routingKey: routingKey
        }),
        consumer: () => ({
            queueOptions: topology.ephemeral,
            exchanges: [topology.exchange],
            queueBindings: [{
                exchange: topology.exchange.exchange,
                routingKey: routingKey
            }]
        })
    }),
    keyedRequest: <Req, Res>(request: Codec<Req>, response: Codec<Res>, routingKey: string): AmqpRequestMethodOptions<Req, Res, [workerId: string], [workerId: string]> => ({
        request,
        response,
        rpc: {
            exchanges: [topology.exchange]
        },
        envelope: k => ({
            exchange: topology.exchange.exchange,
            routingKey: `${routingKey}.${k}`
        }),
        consumer: k => ({
            queueOptions: topology.ephemeral,
            exchanges: [topology.exchange],
            queueBindings: [{
                exchange: topology.exchange.exchange,
                routingKey: `${routingKey}.${k}`
            }]
        })
    })
};
