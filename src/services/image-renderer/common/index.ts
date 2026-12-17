import type { AmqpConnection } from '@blargbot/amqp';
import { AmqpRequestMethod } from '@blargbot/amqp';

import { RenderImageRequest, RenderImageResponse } from './types.js';

export type * from './types.js';

export interface ImageChannel extends AsyncDisposable {
    render: AmqpRequestMethod<RenderImageRequest, RenderImageResponse>;
}

export function getImageChannel(amqp: AmqpConnection, options?: { timeoutMs?: number; }): ImageChannel {
    const stack = new AsyncDisposableStack();
    const render = stack.use(new AmqpRequestMethod(amqp, {
        request: RenderImageRequest,
        response: RenderImageResponse,
        rpc: {
            queues: [{
                queue: 'render-image',
                durable: true
            }],
            timeout: options?.timeoutMs ?? 10_000
        },
        envelope: () => ({
            routingKey: 'render-image'
        }),
        consumer: () => ({
            queue: 'render-image',
            queueOptions: { durable: true }
        })
    }));
    return {
        render,
        async [Symbol.asyncDispose]() {
            await stack.disposeAsync();
        }
    };
};
