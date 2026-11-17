import type { AmqpChannel } from '../AmqpChannel.js';
import { CreateDumpLinkRequest, CreateDumpLinkResponse } from '../messages/CreateDumpLink.js';
import { inferReturnType } from '../util.js';
import { amqpChannelHelper } from './channelMethods.js';

export const getDumpChannel = inferReturnType(async (channel: AmqpChannel) => {
    const queue = await channel.getQueue('dump-requests');
    return amqpChannelHelper.onQueue(channel, queue).defineRequest({
        send: 'create',
        handle: 'handle',
        requestEncoder: CreateDumpLinkRequest,
        responseEncoder: CreateDumpLinkResponse
    });
});
export interface DumpChannel extends Awaited<ReturnType<typeof getDumpChannel>> { }
