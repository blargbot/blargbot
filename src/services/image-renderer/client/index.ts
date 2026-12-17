import type { AmqpConnection } from '@blargbot/amqp';
import type { ImageChannel, RenderImageRequest, RenderImageResponse } from '@blargbot/image-renderer-common';
import { getImageChannel } from '@blargbot/image-renderer-common';

export { RenderImageRequest, RenderImageResponse, SupportedFont } from '@blargbot/image-renderer-common';

export interface ImageRendererClient {
    render(request: RenderImageRequest): Promise<RenderImageResponse>;
}
// eslint-disable-next-line @typescript-eslint/naming-convention, no-useless-assignment
export const ImageRendererClient = class implements ImageRendererClient {
    readonly #connection: ImageChannel;

    public constructor(amqp: AmqpConnection) {
        this.#connection = getImageChannel(amqp);
    }

    public async render(request: RenderImageRequest): Promise<RenderImageResponse> {
        return await this.#connection.render(request);
    }
};
