import type { ImageChannel } from '@blargbot/image-renderer-amqp';

import type { ImageGenerator } from './createImageGenerator.js';

export interface Options {
    readonly images: ImageChannel;
    readonly generator: ImageGenerator;
}

export async function init(options: Options): Promise<AsyncDisposable> {
    const { images, generator } = options;

    const consumer = await images.render.handle(message => generator.render(message));

    return {
        async [Symbol.asyncDispose]() {
            await using _0 = consumer;
        }
    };
}
