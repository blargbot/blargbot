import type { AmqpConnection } from '@blargbot/amqp';
import { AmqpNotificationMethod } from '@blargbot/amqp';

import { ExecuteBBTagRequest } from './types.js';

export type * from './types.js';

export interface BBTagChannel extends AsyncDisposable {
    execute: AmqpNotificationMethod<ExecuteBBTagRequest>;
};

export function getBBTagChannel(amqp: AmqpConnection): BBTagChannel {
    const stack = new AsyncDisposableStack();
    const execute = stack.use(new AmqpNotificationMethod(amqp, {
        codec: ExecuteBBTagRequest,
        publisher: {
            queues: [{ queue: 'execute-bbtag', durable: true }]
        },
        envelope: () => ({
            routingKey: 'execute-bbtag'
        }),
        consumer: () => ({
            queue: 'execute-bbtag'
        })
    }));

    return {
        execute,
        async [Symbol.asyncDispose]() {
            await stack.disposeAsync();
        }
    };
};
