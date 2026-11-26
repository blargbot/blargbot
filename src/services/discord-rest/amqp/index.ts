import type { AmqpChannel } from '@blargbot/amqp';
import { amqpChannelHelper, inferReturnType } from '@blargbot/amqp';
import z from 'zod';

import { DiscordRestRequest, DiscordRestResponse } from './types.js';

export type * from './types.js';

export const getDiscordRestChannel = inferReturnType((channel: AmqpChannel) => {
    return amqpChannelHelper.onQueue(channel, 'discord-rest-requests').defineRequest({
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
