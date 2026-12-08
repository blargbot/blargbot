import type { Amqp } from '@blargbot/amqp';
import { combinePipelines, definePipeline } from '@blargbot/amqp';

import { DiscordChangeEvent } from './types.js';

export type * from './types.js';

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function getDiscordChangeEventChannel(amqp: Amqp) {
    const channel = amqp.createConfirmChannel();
    const publish = definePipeline('discord-change-event', DiscordChangeEvent)
        .partitionBy(x => `guild.${x.guildId}`)
        .keyedBy<DiscordChangeEvent['event']>(e => e)
        .build(channel);
    return combinePipelines({
        publish
    }, channel);
};

export interface DiscordChangeEventChannel extends ReturnType<typeof getDiscordChangeEventChannel> { };
