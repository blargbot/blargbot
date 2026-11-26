import type { RenderImageRequestData, RenderImageResponse } from '@blargbot/image-renderer-amqp';

import type { GeneratorContext } from '../GeneratorContext.js';

export async function thesearch(request: RenderImageRequestData<'thesearch'>, context: GeneratorContext): Promise<RenderImageResponse> {
    return await context.renderApi('thesearch', { text: request.text });
}
