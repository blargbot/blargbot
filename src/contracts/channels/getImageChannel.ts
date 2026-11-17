import type { AmqpChannel } from '../AmqpChannel.js';
import { RenderImageRequest, RenderImageResponse } from '../messages/RenderImage.js';
import { inferReturnType } from '../util.js';
import { amqpChannelHelper } from './channelMethods.js';

export const getImageChannel = inferReturnType(async (channel: AmqpChannel) => {
    const queue = await channel.getQueue('image-requests');
    return amqpChannelHelper.onQueue(channel, queue).defineRequest({
        send: 'render',
        handle: 'handle',
        requestEncoder: RenderImageRequest,
        responseEncoder: RenderImageResponse
    });
});
export interface ImageChannel extends Awaited<ReturnType<typeof getImageChannel>> { }
