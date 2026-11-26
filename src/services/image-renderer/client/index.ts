import type { AmqpChannel, SendOptions } from '@blargbot/amqp';
import type { ImageChannel, RenderImageRequest, RenderImageResponse } from '@blargbot/image-renderer-amqp';
import { getImageChannel } from '@blargbot/image-renderer-amqp';

export { RenderImageRequest, RenderImageResponse, SupportedFont } from '@blargbot/image-renderer-amqp';

export interface ImageRendererClient {
    render(request: RenderImageRequest, options?: SendOptions): Promise<RenderImageResponse>;
}
// eslint-disable-next-line @typescript-eslint/naming-convention, no-useless-assignment
export const ImageRendererClient = class implements ImageRendererClient {
    readonly #connection: ImageChannel;

    public constructor(connection: AmqpChannel) {
        this.#connection = getImageChannel(connection);
    }

    public async render(request: RenderImageRequest, options?: SendOptions): Promise<RenderImageResponse> {
        return await this.#connection.render(request, options);;
    }
};
