import type { Amqp } from '@blargbot/amqp';
import { combinePipelines } from '@blargbot/amqp';

export type * from './types.js';

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function getTemplateChannel(amqp: Amqp) {
    void amqp;
    return combinePipelines({
    });
};

export interface TemplateChannel extends ReturnType<typeof getTemplateChannel> { };
