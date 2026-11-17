import type { RenderImageRequestData, RenderImageResponse } from '@blargbot/contracts';

import type { GeneratorContext } from '../GeneratorContext.js';

export async function $delete(request: RenderImageRequestData<'delete'>, context: GeneratorContext): Promise<RenderImageResponse> {
    return await context.renderApi('delete', { text: request.text });
}
