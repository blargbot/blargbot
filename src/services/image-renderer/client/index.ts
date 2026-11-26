import type { AmqpChannel, SendOptions } from '@blargbot/amqp';
import type { ImageChannel, RenderImageRequest, RenderImageResponse } from '@blargbot/image-renderer-amqp';
import { getImageChannel } from '@blargbot/image-renderer-amqp';

export { RenderImageRequest, RenderImageResponse, SupportedFont } from '@blargbot/image-renderer-amqp';

export class ImageRenderer {
    readonly #connection: ImageChannel;

    public constructor(connection: AmqpChannel) {
        this.#connection = getImageChannel(connection);
    }

    public async render(request: RenderImageRequest, options?: SendOptions): Promise<RenderImageResponse> {
        return await this.#connection.render(request, options);;
    }
}
