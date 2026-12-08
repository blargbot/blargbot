import type { Amqp } from '@blargbot/amqp';
import { combinePipelines, definePipeline } from '@blargbot/amqp';

import { ExecuteBBTagRequest } from './types.js';

export type * from './types.js';

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function getBBTagChannel(amqp: Amqp) {
    const channel = amqp.createConfirmChannel();
    const execute = definePipeline('execute-bbtag', ExecuteBBTagRequest)
        .build(channel);

    return combinePipelines({
        execute
    }, channel);
};
export interface BBTagChannel extends ReturnType<typeof getBBTagChannel> { };
