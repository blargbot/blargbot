import type { RenderImageRequestData, RenderImageResponse } from '@blargbot/image-renderer-common';

import type { GeneratorContext } from '../GeneratorContext.js';

export async function shit(request: RenderImageRequestData<'shit'>, context: GeneratorContext): Promise<RenderImageResponse> {
    return await context.renderApi('shit', { text: request.text, plural: request.plural });
}
