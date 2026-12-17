import type { AmqpConnection } from '@blargbot/amqp';
import { AmqpRequestMethod } from '@blargbot/amqp';

import { DiscordRestRequest, DiscordRestResponse } from './types.js';

export type * from './types.js';

export interface DiscordRestChannel extends AsyncDisposable {
    readonly request: AmqpRequestMethod<DiscordRestRequest, DiscordRestResponse>;
}
export function getDiscordRestChannel(amqp: AmqpConnection, options?: { timeoutMs?: number; }): DiscordRestChannel {
    const stack = new AsyncDisposableStack();
    const request = stack.use(new AmqpRequestMethod(amqp, {
        request: DiscordRestRequest,
        response: DiscordRestResponse,
        rpc: {
            queues: [{ queue: 'discord-rest-requests', durable: true }],
            timeout: options?.timeoutMs
        },
        envelope: () => ({
            routingKey: 'discord-rest-requests'
        }),
        consumer: () => ({
            queue: 'discord-rest-requests',
            queueOptions: { durable: true }
        })
    }));
    return {
        request,
        async [Symbol.asyncDispose]() {
            await stack.disposeAsync();
        }
    };
};
