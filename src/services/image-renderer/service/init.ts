import type { ImageChannel } from '@blargbot/image-renderer-common';

import type { ImageGenerator } from './createImageGenerator.js';

export interface Options {
    readonly images: ImageChannel;
    readonly generator: ImageGenerator;
}

export function init(options: Options): AsyncDisposable {
    const { images, generator } = options;

    const consumer = images.render.handle(message => generator.render(message));

    return {
        async [Symbol.asyncDispose]() {
            await using _0 = consumer;
        }
    };
}
