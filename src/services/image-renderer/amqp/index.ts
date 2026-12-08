import type { Amqp } from '@blargbot/amqp';
import { combinePipelines, definePipeline } from '@blargbot/amqp';

import { RenderImageRequest, RenderImageResponse } from './types.js';

export type * from './types.js';

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function getImageChannel(amqp: Amqp) {
    const channel = amqp.createConfirmChannel();
    const render = definePipeline('render-image', RenderImageRequest)
        .withReply(RenderImageResponse)
        .build(channel);

    return combinePipelines({
        render
    }, channel);
};
export interface ImageChannel extends ReturnType<typeof getImageChannel> { }
