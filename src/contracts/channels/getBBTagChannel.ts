import type { AmqpChannel } from '../AmqpChannel.js';
import { ExecuteBBTagRequest, ExecuteBBTagResponse, ResumeBBTagMessage, SuspendBBTagMessage } from '../messages/ExecuteBBTag.js';
import { inferReturnType } from '../util.js';
import { amqpChannelHelper } from './channelMethods.js';

export const getBBTagChannel = inferReturnType(async (channel: AmqpChannel) => {
    const executeExchange = await channel.getExchange('bbtag-requests', 'x-modulus-hash');
    const suspendQueue = await channel.getQueue('bbtag-suspend');
    const resumeExchange = await channel.getExchange('bbtag-resume', 'x-modulus-hash');

    return amqpChannelHelper.merge(
        amqpChannelHelper.onExchange(channel, executeExchange).defineRequest({
            routingKey: message => message.guildId.toString(),
            bindPattern: '',
            send: 'execute',
            handle: 'handleExecute',
            requestEncoder: ExecuteBBTagRequest,
            responseEncoder: ExecuteBBTagResponse
        }),
        amqpChannelHelper.onQueue(channel, suspendQueue).defineNotification({
            send: 'suspend',
            handle: 'handleSuspend',
            encoder: SuspendBBTagMessage
        }),
        amqpChannelHelper.onExchange(channel, resumeExchange).defineNotification({
            routingKey: message => message.guildId.toString(),
            bindPattern: '',
            send: 'resume',
            handle: 'handleResume',
            encoder: ResumeBBTagMessage
        })
    );
});
export interface BBTagChannel extends Awaited<ReturnType<typeof getBBTagChannel>> { }
