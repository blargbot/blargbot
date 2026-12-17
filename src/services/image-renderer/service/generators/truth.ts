import type { RenderImageRequestData, RenderImageResponse } from '@blargbot/image-renderer-common';
import { asBuffer } from '@blargbot/util';
import sharp from 'sharp';

import type { GeneratorContext } from '../GeneratorContext.js';

export async function truth(request: RenderImageRequestData<'truth'>, context: GeneratorContext): Promise<RenderImageResponse> {
    const { data } = await sharp(context.getLocal('truth.png').path)
        .composite([{
            input: asBuffer(await context.renderText(request.text, {
                font: 'AnnieUseYourTelescope.ttf',
                width: 96,
                height: 114,
                gravity: 'North'
            })),
            left: 95,
            top: 289
        }])
        .png()
        .toUint8Array();

    return { data, fileName: 'truth.png' };
}
