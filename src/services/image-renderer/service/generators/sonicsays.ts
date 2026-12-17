import type { RenderImageRequestData, RenderImageResponse } from '@blargbot/image-renderer-common';

import type { GeneratorContext } from '../GeneratorContext.js';

export async function sonicsays(request: RenderImageRequestData<'sonicsays'>, context: GeneratorContext): Promise<RenderImageResponse> {
    return await context.renderApi('sonicsays', { text: request.text });
}
