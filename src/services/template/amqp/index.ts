import type { AmqpChannel } from '@blargbot/amqp';
import { inferReturnType } from '@blargbot/amqp';

export type * from './types.js';

export const getTemplateChannel = inferReturnType((channel: AmqpChannel) => {
    void channel;
    return {
    };
});
export interface TemplateChannel extends ReturnType<typeof getTemplateChannel> { };
