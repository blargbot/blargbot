import type { AmqpChannel } from '@blargbot/amqp';
import { inferReturnType } from '@blargbot/amqp';

export type * from './types.js';

// eslint-disable-next-line @typescript-eslint/naming-convention
export const get_TemplateChannel = inferReturnType((channel: AmqpChannel) => {
    void channel;
    return {
    };
});
// eslint-disable-next-line @typescript-eslint/naming-convention
export interface _TemplateChannel extends ReturnType<typeof get_TemplateChannel> { };
