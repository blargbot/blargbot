import type { BlobPart } from 'node:buffer';

import type { DiscordRestChannel } from '@blargbot/discord-rest-amqp';
import type { RestManager } from '@discordeno/rest';
import z from 'zod';

export interface RestProxyOptions {
    readonly channel: DiscordRestChannel;
    readonly discord: RestManager;
}

function toArrayBuffer(value: ArrayBufferView): BlobPart {
    if (value.buffer instanceof ArrayBuffer)
        return value as BlobPart;
    const u8 = new Uint8Array(value.byteLength);
    u8.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    return u8;
}

export async function consumeRestProxyMessages(options: RestProxyOptions): Promise<AsyncDisposable> {
    const { channel, discord } = options;
    return await channel.request.handle(
        async ({ method, url, files, body, ...options }) => {
            try {
                const realFiles = files?.map(f => ({ name: f.name, blob: new Blob([toArrayBuffer(f.bytes)], { type: f.contentType }) }));
                let realBody;
                if (body.kind === 'formData') {
                    realBody = new FormData();
                    for (const entry of body.entries) {
                        if (entry.kind === 'text') {
                            realBody.append(entry.field, entry.value);
                        } else {
                            realBody.append(entry.field, new Blob([toArrayBuffer(entry.bytes)], { type: entry.contentType }), entry.name);
                        }
                    }
                } else {
                    realBody = body.value;
                }

                const response = await discord.makeRequest(method, url, { ...options, files: realFiles, body: realBody });
                if (response === undefined || response === null)
                    return { status: 204, statusText: 'NoContent', body: undefined };
                return { status: 200, statusText: 'Ok', body: response };
            } catch (error) {
                if (error instanceof Error) {
                    const parsed = discordenoErrorCause.safeParse(error.cause);
                    if (parsed.success) {
                        const { status, statusText, ...body } = parsed.data;
                        return { status, statusText, body };
                    }
                }
                return {
                    status: 500,
                    statusText: 'InternalServerError',
                    body: {
                        ok: false,
                        body: 'Unexpected error',
                        error: String(error)
                    }
                };
            }
        }
    );
}

const discordenoErrorCause = z.strictObject({
    ok: z.boolean(),
    status: z.number(),
    statusText: z.string().optional(),
    error: z.string().optional(),
    body: z.unknown()
});
