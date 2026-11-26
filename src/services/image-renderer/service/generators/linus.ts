import type { RenderImageRequestData, RenderImageResponse } from '@blargbot/image-renderer-amqp';

import type { GeneratorContext } from '../GeneratorContext.js';

export async function linus(request: RenderImageRequestData<'linus'>, context: GeneratorContext): Promise<RenderImageResponse> {
    return await context.renderApi('linus', { image: request.imageUrl });
}
