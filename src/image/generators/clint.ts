import type { RenderImageRequestData, RenderImageResponse } from '@blargbot/contracts';

import type { GeneratorContext } from '../GeneratorContext.js';

export async function clint(request: RenderImageRequestData<'clint'>, context: GeneratorContext): Promise<RenderImageResponse> {
    return await context.renderApi('clint', { image: request.imageUrl });
}
