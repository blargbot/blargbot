import type { AmqpChannel } from '@blargbot/amqp';
import { amqpChannelHelper, inferReturnType } from '@blargbot/amqp';

import { ExecuteBBTagRequest } from './types.js';

export type * from './types.js';

export const getBBTagChannel = inferReturnType((channel: AmqpChannel) => {
    return {
        ...amqpChannelHelper.onQueue(channel, 'execute-bbtag')
            .defineNotification({
                handle: 'handleExecute',
                send: 'execute',
                encoder: ExecuteBBTagRequest
            })
    };
});
export interface BBTagChannel extends ReturnType<typeof getBBTagChannel> { };
