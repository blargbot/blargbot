/* eslint-disable @typescript-eslint/naming-convention */
import { Codec } from '@blargbot/codec';

export type SupportedFont = Codec.Infer<typeof SupportedFont>;
export const SupportedFont = Codec.enum([
    'ARCENA.ttf',
    'arial.ttf',
    'animeace.ttf',
    'AnnieUseYourTelescope.ttf',
    'comicjens.ttf',
    'impact.ttf',
    'SFToontime.ttf',
    'delius.ttf',
    'IndieFlower.ttf',
    'Roboto-Regular.ttf',
    'Ubuntu-Regular.ttf',
    'comicsans.ttf',
    'whitney.ttf'
]);

export type RenderImageRequest = Codec.Infer<typeof RenderImageRequest>;
export const RenderImageRequest = Codec.taggedUnion('type', [
    Codec.strictObject({
        type: Codec.enum(['truth', 'clyde', 'clippy', 'delete', 'pccheck', 'sonicsays', 'thesearch']),
        text: Codec.string
    }),
    Codec.strictObject({
        type: Codec.enum(['starVsTheForcesOf', 'distort', 'art', 'clint', 'linus']),
        imageUrl: Codec.string
    }),
    Codec.strictObject({
        type: Codec.literal('stupid'),
        imageUrl: Codec.string.optional(),
        text: Codec.string
    }),
    Codec.strictObject({
        type: Codec.literal('pixelate'),
        imageUrl: Codec.string,
        scale: Codec.number
    }),
    Codec.strictObject({
        type: Codec.literal('free'),
        top: Codec.string,
        bottom: Codec.string.optional()
    }),
    Codec.strictObject({
        type: Codec.literal('caption'),
        imageUrl: Codec.string,
        top: Codec.string.optional(),
        bottom: Codec.string.optional(),
        font: SupportedFont
    }),
    Codec.strictObject({
        type: Codec.literal('cah'),
        white: Codec.string.array(),
        black: Codec.string
    }),
    Codec.strictObject({
        type: Codec.literal('emoji'),
        name: Codec.string,
        size: Codec.number,
        svg: Codec.boolean
    }),
    Codec.strictObject({
        type: Codec.literal('color'),
        color: Codec.string.readonlyArray()
    }),
    Codec.strictObject({
        type: Codec.literal('shit'),
        text: Codec.string,
        plural: Codec.boolean
    })
]);
export type RenderImageRequestData<Type extends RenderImageRequest['type']> = RenderImageRequest extends infer Payload
    ? Payload extends { type: infer R; }
    ? Type extends R
    ? Payload
    : never
    : never
    : never;

export const RenderImageResponse = Codec.strictObject({
    fileName: Codec.string,
    data: Codec.bytesView
}).nullable();
export type RenderImageResponse = Codec.Infer<typeof RenderImageResponse>;
