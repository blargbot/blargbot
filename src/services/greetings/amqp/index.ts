import type { AmqpChannel } from '@blargbot/amqp';
import { inferReturnType } from '@blargbot/amqp';

export type * from './types.js';

export const getGreetingsChannel = inferReturnType((channel: AmqpChannel) => {
    void channel;
    return {
    };
});

export interface GreetingsChannel extends ReturnType<typeof getGreetingsChannel> { };
