import type { Amqp } from '@blargbot/amqp';
import { combinePipelines, definePipeline } from '@blargbot/amqp';

import { StreamMessagesItem, StreamMessagesRequest } from './types.js';

export type * from './types.js';

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function getDiscordMessageStreamChannel(amqp: Amqp) {
    const channel = amqp.createConfirmChannel();
    const stream = definePipeline('discord-message-stream', StreamMessagesRequest)
        .withStream(StreamMessagesItem)
        .build(channel);

    return combinePipelines({
        stream
    }, channel);
};
export interface DiscordMessageStreamChannel extends ReturnType<typeof getDiscordMessageStreamChannel> { };
