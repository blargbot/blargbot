import type { RenderImageRequestData, RenderImageResponse } from '@blargbot/image-renderer-common';

import type { GeneratorContext } from '../GeneratorContext.js';

export async function color(request: RenderImageRequestData<'color'>, context: GeneratorContext): Promise<RenderImageResponse> {
    return await context.renderApi('color', { color: request.color });
}
