import type { Amqp } from '@blargbot/amqp';
import { combinePipelines, definePipeline } from '@blargbot/amqp';

import { DiscordRestRequest, DiscordRestResponse } from './types.js';

export type * from './types.js';

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function getDiscordRestChannel(amqp: Amqp) {
    const channel = amqp.createConfirmChannel();
    const request = definePipeline('discord-rest-requests', DiscordRestRequest)
        .withReply(DiscordRestResponse)
        .build(channel);

    return combinePipelines({
        request
    }, channel);
};
export interface DiscordRestChannel extends Awaited<ReturnType<typeof getDiscordRestChannel>> { }
