import type { AmqpConnection } from '@blargbot/amqp';
import type { DiscordRestRequest } from '@blargbot/discord-rest-common';
import { getDiscordRestChannel } from '@blargbot/discord-rest-common';
import { waitWithAbort } from '@blargbot/util';
import type { MakeRequestOptions, RequestMethods, RestManager, RestRequestRejection } from '@discordeno/rest';

export function installRequestHandler<Discord extends RestManager>(discord: Discord, amqp: AmqpConnection): Discord & AsyncDisposable {
    const queue = getDiscordRestChannel(amqp, { timeoutMs: discord.requestTimeout });
    discord.makeRequest = async<T>(method: RequestMethods, url: string, options?: MakeRequestOptions): Promise<T> => {
        const path = url.startsWith('/') ? url as `/${string}` : `/${url}` as const;

        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        const { body, files, headers, reason, runThroughQueue, signal, unauthorized } = options ?? {};

        let bodyVal: DiscordRestRequest['body'];
        if (body instanceof FormData) {
            bodyVal = {
                kind: 'formData',
                entries: []
            };
            const e = bodyVal.entries;
            await waitWithAbort(Promise.all(body.entries().map(async ([field, entry]) => e.push(typeof entry === 'string' ? {
                kind: 'text',
                field,
                value: entry
            } : {
                kind: 'file',
                field,
                contentType: entry.type,
                name: entry.name,
                bytes: await entry.bytes()
            }))), signal);
        } else {
            bodyVal = {
                kind: 'json',
                value: body
            };
        }

        const response = await waitWithAbort(queue.request(
            {
                method,
                url: path,
                headers,
                reason,
                runThroughQueue,
                unauthorized,
                files: files === undefined ? undefined : await waitWithAbort(Promise.all(files.map(async f => ({
                    name: f.name,
                    contentType: f.blob.type,
                    bytes: await f.blob.bytes()
                }))), signal),
                body: bodyVal
            }
        ), signal);

        if (response.status < 200 || response.status >= 400) {
            throw discord.createRequestError(new Error(), {
                status: response.status,
                statusText: response.statusText,
                ...response.body as Omit<RestRequestRejection, 'status' | 'statusText'>
            });
        }

        return response.body as T;
    };

    if (isAsyncDisposable(discord) || isDisposable(discord)) {
        const previous = (Symbol.asyncDispose in discord ? discord[Symbol.asyncDispose] : discord[Symbol.dispose]).bind(discord);
        const scope = new AsyncDisposableStack();
        scope.defer(previous);
        scope.use(queue);
        return Object.defineProperty(
            discord,
            Symbol.asyncDispose,
            {
                value: () => scope.disposeAsync(),
                configurable: true,
                writable: true,
                enumerable: false
            }
        );
    }

    return Object.assign(discord, { [Symbol.asyncDispose]: queue[Symbol.asyncDispose].bind(queue) });
}

function isDisposable(target: object): target is Disposable {
    return Symbol.dispose in target && typeof target[Symbol.dispose] === 'function';
}

function isAsyncDisposable(target: object): target is AsyncDisposable {
    return Symbol.asyncDispose in target && typeof target[Symbol.asyncDispose] === 'function';
}
