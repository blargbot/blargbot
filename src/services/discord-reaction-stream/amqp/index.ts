import type { Amqp } from '@blargbot/amqp';
import { combinePipelines, definePipeline } from '@blargbot/amqp';

import { StreamReactionsItem, StreamReactionsRequest } from './types.js';

export type * from './types.js';

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function getDiscordReactionStreamChannel(amqp: Amqp) {
    const channel = amqp.createConfirmChannel();
    const stream = definePipeline('discord-reaction-stream', StreamReactionsRequest)
        .withStream(StreamReactionsItem)
        .build(channel);

    return combinePipelines({
        stream
    }, channel);
};
export interface DiscordReactionStreamChannel extends ReturnType<typeof getDiscordReactionStreamChannel> { };
