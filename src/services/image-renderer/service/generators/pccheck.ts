import type { RenderImageRequestData, RenderImageResponse } from '@blargbot/image-renderer-amqp';

import type { GeneratorContext } from '../GeneratorContext.js';

export async function pccheck(request: RenderImageRequestData<'pccheck'>, context: GeneratorContext): Promise<RenderImageResponse> {
    return await context.renderApi('pccheck', { text: request.text });
}
