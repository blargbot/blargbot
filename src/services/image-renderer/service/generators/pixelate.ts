import type { RenderImageRequestData, RenderImageResponse } from '@blargbot/image-renderer-common';
import sharp from 'sharp';

import type { GeneratorContext } from '../GeneratorContext.js';

export async function pixelate(request: RenderImageRequestData<'pixelate'>, context: GeneratorContext): Promise<RenderImageResponse> {
    const pixelated = await sharp(await context.getRemote(request.imageUrl))
        .resize(request.scale, request.scale, { fit: 'inside' })
        .toBuffer();

    const { data } = await sharp(pixelated)
        .resize(256, 256, { fit: 'outside', kernel: 'nearest' })
        .png()
        .toUint8Array();

    return { data, fileName: 'pixelate.png' };
}
