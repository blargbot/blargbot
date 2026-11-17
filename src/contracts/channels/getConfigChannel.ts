import type { AmqpChannel } from '../AmqpChannel.js';
import { StringMessage } from '../messages/StringMessage.js';
import { inferReturnType } from '../util.js';
import { amqpChannelHelper } from './channelMethods.js';

export const getConfigChannel = inferReturnType(async (channel: AmqpChannel) => {
    const exchange = await channel.getExchange('config', 'direct');

    const x = amqpChannelHelper.onExchange(channel, exchange);
    return amqpChannelHelper.merge(
        x.defineNotification({
            routingKey: 'set-discord-token',
            bindPattern: 'set-discord-token',
            send: 'setDiscordToken',
            handle: 'handleSetDiscordToken',
            encoder: StringMessage
        })
    );
});
export interface ConfigChannel extends Awaited<ReturnType<typeof getConfigChannel>> { }
