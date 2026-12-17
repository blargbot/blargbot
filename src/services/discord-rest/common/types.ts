/* eslint-disable no-useless-assignment */
/* eslint-disable @typescript-eslint/naming-convention */

import { Codec } from '@blargbot/codec';

const file = {
    name: Codec.string,
    contentType: Codec.string,
    bytes: Codec.bufferView
};
const unknown = Codec.unknown();

export interface DiscordRestRequest extends Codec.Infer<typeof DiscordRestRequest> { }
export const DiscordRestRequest = Codec.strictObject({
    method: Codec.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
    url: Codec.string.refine((v): v is `/${string}` => v.startsWith('/')),
    unauthorized: Codec.boolean.optional(),
    reason: Codec.string.optional(),
    runThroughQueue: Codec.boolean.optional(),
    headers: Codec.record(
        Codec.string,
        Codec.string
    ).optional(),
    files: Codec.strictObject(file).array().optional(),
    body: Codec.taggedUnion('kind', [
        Codec.strictObject({
            kind: Codec.literal('formData'),
            entries: Codec.taggedUnion('kind', [
                Codec.strictObject({
                    kind: Codec.literal('text'),
                    field: Codec.string,
                    value: unknown
                }),
                Codec.strictObject({
                    kind: Codec.literal('file'),
                    field: Codec.string,
                    ...file
                })
            ]).array()
        }),
        Codec.strictObject({
            kind: Codec.literal('json'),
            value: unknown
        })
    ])
});

export const DiscordRestResponse = Codec.strictObject({
    status: Codec.uint8,
    statusText: Codec.string.optional(),
    body: Codec.unknown()
});
export type DiscordRestResponse = Codec.Infer<typeof DiscordRestResponse>;
