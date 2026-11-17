import z from 'zod';

import type { AmqpChannel } from '../AmqpChannel.js';
import { DiscordRestRequest, DiscordRestResponse } from '../messages/DiscordRest.js';
import { inferReturnType } from '../util.js';
import { amqpChannelHelper } from './channelMethods.js';

export const getDiscordRestChannel = inferReturnType(async (channel: AmqpChannel) => {
    const queue = await channel.getQueue('discord-rest-requests');
    return amqpChannelHelper.onQueue(channel, queue).defineRequest({
        send: 'send',
        handle: 'handle',
        requestEncoder: DiscordRestRequest,
        responseEncoder: DiscordRestResponse,
        badRequest(error) {
            if (!(error instanceof z.ZodError)) throw error;

            return {
                status: 400,
                statusText: 'BadRequest',
                body: {
                    ok: false,
                    body: error.issues,
                    error: error.message
                }
            };
        }
    });
});
export interface DiscordRestChannel extends Awaited<ReturnType<typeof getDiscordRestChannel>> { }
