import type { AmqpChannel } from '@blargbot/amqp';
import { amqpChannelHelper, inferReturnType } from '@blargbot/amqp';

import { RenderImageRequest, RenderImageResponse } from './types.js';

export type * from './types.js';

export const getImageChannel = inferReturnType((channel: AmqpChannel) => {
    return amqpChannelHelper.onQueue(channel, 'image-requests').defineRequest({
        send: 'render',
        handle: 'handle',
        requestEncoder: RenderImageRequest,
        responseEncoder: RenderImageResponse
    });
});
export interface ImageChannel extends ReturnType<typeof getImageChannel> { };
