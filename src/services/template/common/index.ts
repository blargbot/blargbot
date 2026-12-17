import type { AmqpConnection } from '@blargbot/amqp';
import { AmqpNotificationMethod } from '@blargbot/amqp';
import { Codec } from '@blargbot/codec';

export type * from './types.js';

export interface TemplateChannel extends AsyncDisposable {
    test: AmqpNotificationMethod<object>;
};

export function getTemplateChannel(amqp: AmqpConnection): TemplateChannel {
    const stack = new AsyncDisposableStack();
    const test = stack.use(new AmqpNotificationMethod(amqp, {
        codec: Codec.object({}),
        publisher: {

        },
        envelope: () => ({

        }),
        consumer: () => ({

        })
    }));

    return {
        test,
        async [Symbol.asyncDispose]() {
            await stack.disposeAsync();
        }
    };
};
