import type { Amqp } from '@blargbot/amqp';
import { combinePipelines, definePipeline } from '@blargbot/amqp';

import { StreamInteractionsItem, StreamInteractionsRequest } from './types.js';

export type * from './types.js';

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function getDiscordInteractionStreamChannel(amqp: Amqp) {
    const channel = amqp.createConfirmChannel();
    const stream = definePipeline('discord-interaction-stream', StreamInteractionsRequest)
        .withStream(StreamInteractionsItem)
        .build(channel);

    return combinePipelines({
        stream
    }, channel);
}
export interface DiscordInteractionStreamChannel extends ReturnType<typeof getDiscordInteractionStreamChannel> { };
