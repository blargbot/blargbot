import { randomUUID } from 'node:crypto';

import { usingTimeout, whenAborted } from '@blargbot/util';

import type { AmqpChannel, AmqpConsumeOptions, AmqpConsumer, AmqpExchange, AmqpGetExchange, AmqpGetQueue, AmqpQueue, AmqpReplyOptions } from './AmqpConnection.js';
import type { AmqpMessage } from './AmqpMessage.js';
import { ReplyTarget } from './ReplyTarget.js';

export interface SendOptions {
    signal?: AbortSignal;
    ttl?: number;
}
export type AmqpChannelMethods<
    Send extends PropertyKey,
    Handle extends PropertyKey,
    Request,
    Response = void,
    SendArgs extends readonly unknown[] = [],
    HandleArgs extends readonly unknown[] = [],
    Extra = unknown
>
    = (
        { [P in Send]: (...args: [message: Request, ...SendArgs, options?: SendOptions]) => Promise<Response> }
        & { [P in Handle]: (...args: [handler: (message: Request) => Awaitable<Response>, ...HandleArgs]) => Promise<AmqpConsumer> }
        & Extra
    ) extends infer P ? { [R in keyof P]: P[R] } : never

interface AmqpEncoder<Message> {
    encodeAsync(message: Message): Promise<AmqpMessage>;
    decodeAsync(message: AmqpMessage): Promise<Message>;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type MergeAmqpChannelMethods<T extends AmqpChannelMethods<never, never, any, any, any, any>>
    = (T extends unknown ? (value: T) => void : never) extends ((value: infer R) => void)
    ? { [P in keyof R]: R[P] }
    : never;

export interface ChannelExchangeMethodHelper {
    defineNotification<const Send extends PropertyKey, const Handle extends PropertyKey, Message>(options: {
        routingKey: string | ((message: Message) => string);
        bindPattern: string;
        send: Send;
        handle: Handle;
        encoder: AmqpEncoder<Message>;
        sendOptions?: (message: Message, encoded: AmqpMessage) => Omit<AmqpReplyOptions, 'replyTo' | 'signal'>;
        consumeOptions?: Omit<AmqpConsumeOptions, 'noAck' | 'exclusive'>;
        badRequest?: (error: unknown) => void;
    }): AmqpChannelMethods<Send, Handle, Message>;
    defineRequest<const Send extends PropertyKey, const Handle extends PropertyKey, Request, Response>(options: {
        routingKey: string | ((message: Request) => string);
        bindPattern: string;
        send: Send;
        handle: Handle;
        requestEncoder: AmqpEncoder<Request>;
        responseEncoder: AmqpEncoder<Response>;
        sendOptions?: (message: Request, encoded: AmqpMessage) => Omit<AmqpReplyOptions, 'replyTo' | 'signal'>;
        replyOptions?: (message: Response, encoded: AmqpMessage) => Omit<AmqpReplyOptions, 'replyTo'>;
        consumeOptions?: Omit<AmqpConsumeOptions, 'noAck' | 'exclusive'>;
        badRequest?: (error: unknown) => Response;
    }): AmqpChannelMethods<Send, Handle, Request, Response, [], [], AsyncDisposable>;
    defineWorkerNotification<const Send extends PropertyKey, const Handle extends PropertyKey, Message>(options: {
        routingKey: string | ((message: Message) => string);
        bindPattern: string;
        send: Send;
        handle: Handle;
        workerId: string;
        encoder: AmqpEncoder<Message>;
        sendOptions?: (message: Message, encoded: AmqpMessage) => Omit<AmqpReplyOptions, 'replyTo' | 'signal'>;
        consumeOptions?: Omit<AmqpConsumeOptions, 'noAck' | 'exclusive'>;
        badRequest?: (error: unknown) => void;
    }): AmqpChannelMethods<Send, Handle, Message, void, [workerId: string]>;
    defineWorkerRequest<const Send extends PropertyKey, const Handle extends PropertyKey, Request, Response>(options: {
        routingKey: string | ((message: Request) => string);
        bindPattern: string;
        send: Send;
        handle: Handle;
        workerId: string;
        requestEncoder: AmqpEncoder<Request>;
        responseEncoder: AmqpEncoder<Response>;
        sendOptions?: (message: Request, encoded: AmqpMessage) => Omit<AmqpReplyOptions, 'replyTo' | 'signal'>;
        replyOptions?: (message: Response, encoded: AmqpMessage) => Omit<AmqpReplyOptions, 'replyTo' | 'signal'>;
        consumeOptions?: Omit<AmqpConsumeOptions, 'noAck' | 'exclusive'>;
        badRequest?: (error: unknown) => Response;
    }): AmqpChannelMethods<Send, Handle, Request, Response, [workerId: string], [], AsyncDisposable>;
}
export interface ChannelQueueMethodHelper {
    defineNotification<const Send extends PropertyKey, const Handle extends PropertyKey, Message>(options: {
        send: Send;
        handle: Handle;
        encoder: AmqpEncoder<Message>;
        sendOptions?: (message: Message, encoded: AmqpMessage) => Omit<AmqpReplyOptions, 'replyTo' | 'signal'>;
        consumeOptions?: Omit<AmqpConsumeOptions, 'noAck'>;
        badRequest?: (error: unknown) => void;
    }): AmqpChannelMethods<Send, Handle, Message>;
    defineRequest<const Send extends PropertyKey, const Handle extends PropertyKey, Request, Response>(options: {
        send: Send;
        handle: Handle;
        requestEncoder: AmqpEncoder<Request>;
        responseEncoder: AmqpEncoder<Response>;
        sendOptions?: (message: Request, encoded: AmqpMessage) => Omit<AmqpReplyOptions, 'replyTo' | 'signal'>;
        replyOptions?: (message: Response, encoded: AmqpMessage) => Omit<AmqpReplyOptions, 'replyTo'>;
        consumeOptions?: Omit<AmqpConsumeOptions, 'noAck'>;
        badRequest?: (error: unknown) => Response;
    }): AmqpChannelMethods<Send, Handle, Request, Response, [], [], AsyncDisposable>;
}

export const amqpChannelHelper = {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    merge<const Methods extends ReadonlyArray<AmqpChannelMethods<never, never, any, any, any, any, AsyncDisposable>>>(...args: Methods): MergeAmqpChannelMethods<Methods[number]> {
        const result: Partial<MergeAmqpChannelMethods<Methods[number]>> = {};
        for (const arg of args)
            Object.assign(result, arg);
        let disposed = false;
        Object.assign(result, {
            async [Symbol.asyncDispose]() {
                if (disposed)
                    return;

                disposed = true;
                let i = args.length;;
                try {
                    for (i--; i >= 0; i--)
                        await args[i][Symbol.asyncDispose]();
                } catch (error) {
                    let finalError = error;
                    for (i--; i >= 0; i--) {
                        try {
                            await args[i][Symbol.asyncDispose]();
                        } catch (err) {
                            finalError = err;
                        }
                    }
                    throw finalError;
                }
            }
        });
        return result as MergeAmqpChannelMethods<Methods[number]>;
    },
    onExchange,
    onQueue
};

function onExchange(exchange: AmqpExchange): ChannelExchangeMethodHelper
function onExchange(channel: AmqpChannel, name: string, type: string, options?: AmqpGetExchange): ChannelExchangeMethodHelper
function onExchange(...args: [queue: AmqpExchange] | [channel: AmqpChannel, name: string, type: string, options?: AmqpGetExchange]): ChannelExchangeMethodHelper {
    const [channel, exchangePromise, exchangeName] = args.length === 1
        ? [args[0].channel, Promise.resolve(args[0]), args[0].name] as const
        : [args[0], args[0].getExchange(args[1], args[2], args[3]), args[1]] as const;
    let exchange = args.length === 1 ? args[0] : undefined;

    return {
        defineNotification(options) {
            const { routingKey, bindPattern, send, handle, encoder, sendOptions, consumeOptions, badRequest } = options;

            return stronglyType(send, handle, (send, handle) => ({
                async [send](message, options) {
                    using signal = getSignal(options);
                    const request = await encoder.encodeAsync(message);
                    const rk = typeof routingKey === 'function' ? routingKey(message) : routingKey;
                    exchange ??= await exchangePromise;
                    await exchange.send(rk, request, {
                        expiration: options?.ttl,
                        ...sendOptions?.(message, request),
                        signal
                    });
                },
                async [handle](handler) {
                    return await consumeTemporaryQueue(
                        channel, exchangeName, exchange ??= await exchangePromise, bindPattern,
                        queue => consumeWithoutReply(
                            queue, encoder, handler, badRequest,
                            { ...consumeOptions, exclusive: true }
                        )
                    );
                }
            }));
        },
        defineWorkerNotification(options) {
            const { routingKey, bindPattern, send, handle, workerId, encoder, sendOptions, consumeOptions, badRequest } = options;
            const queuePrefix = `${exchangeName}.${bindPattern}`;

            return stronglyType(send, handle, (send, handle) => ({
                async [send](message, workerId, options) {
                    using signal = getSignal(options);
                    const request = await encoder.encodeAsync(message);
                    const rk = typeof routingKey === 'function' ? routingKey(message) : routingKey;
                    exchange ??= await exchangePromise;
                    await exchange.send(`${rk}.${workerId}`, request, {
                        expiration: options?.ttl,
                        ...sendOptions?.(message, request),
                        signal
                    });
                },
                async [handle](handler) {
                    return await consumeTemporaryQueue(
                        channel, `${queuePrefix}.${workerId}`, exchange ??= await exchangePromise, `${bindPattern}.${workerId}`,
                        queue => consumeWithoutReply(
                            queue, encoder, handler, badRequest,
                            { ...consumeOptions, exclusive: true }
                        )
                    );
                }
            }));
        },
        defineRequest(options) {
            const { routingKey, bindPattern, send, handle, requestEncoder, responseEncoder, sendOptions, replyOptions, consumeOptions, badRequest } = options;
            const queuePrefix = `${exchangeName}.${bindPattern}`;
            const replyTo = new ReplyTarget({ channel, queuePrefix });

            return stronglyType(send, handle, (send, handle) => ({
                async [send](message, options) {
                    using signal = getSignal(options);
                    const request = await requestEncoder.encodeAsync(message);
                    const rk = typeof routingKey === 'function' ? routingKey(message) : routingKey;
                    const response = await replyTo.getExchangeResponse(exchange ??= await exchangePromise, rk, request, {
                        expiration: options?.ttl,
                        ...sendOptions?.(message, request),
                        signal
                    });
                    return await responseEncoder.decodeAsync(response);
                },
                async [handle](handler) {
                    return await consumeTemporaryQueue(
                        channel, queuePrefix, exchange ??= await exchangePromise, bindPattern,
                        queue => consumeWithReply(
                            queue, requestEncoder, responseEncoder, handler, badRequest,
                            { ...consumeOptions, exclusive: true }, replyOptions
                        )
                    );
                },
                async [Symbol.asyncDispose]() {
                    await replyTo[Symbol.asyncDispose]();
                }
            }));
        },
        defineWorkerRequest(options) {
            const { routingKey, bindPattern, send, handle, workerId, requestEncoder, responseEncoder, sendOptions, replyOptions, consumeOptions, badRequest } = options;
            const queuePrefix = `${exchangeName}.${bindPattern}`;
            const replyTo = new ReplyTarget({ channel, queuePrefix });

            return stronglyType(send, handle, (send, handle) => ({
                async [send](message, workerId, options) {
                    using signal = getSignal(options);
                    const request = await requestEncoder.encodeAsync(message);
                    const rk = typeof routingKey === 'function' ? routingKey(message) : routingKey;
                    const response = await replyTo.getExchangeResponse(exchange ??= await exchangePromise, `${rk}.${workerId}`, request, {
                        expiration: options?.ttl,
                        ...sendOptions?.(message, request),
                        signal
                    });
                    return await responseEncoder.decodeAsync(response);
                },
                async [handle](handler) {
                    return await consumeTemporaryQueue(
                        channel, `${queuePrefix}.${workerId}`, exchange ??= await exchangePromise, `${bindPattern}.${workerId}`,
                        queue => consumeWithReply(
                            queue, requestEncoder, responseEncoder, handler, badRequest,
                            { ...consumeOptions, exclusive: true }, replyOptions
                        )
                    );
                },
                async [Symbol.asyncDispose]() {
                    await replyTo[Symbol.asyncDispose]();
                }
            }));
        }
    };
}

function onQueue(queue: AmqpQueue): ChannelQueueMethodHelper;
function onQueue(channel: AmqpChannel, name: string, options?: AmqpGetQueue): ChannelQueueMethodHelper
function onQueue(...args: [queue: AmqpQueue] | [channel: AmqpChannel, name: string, options?: AmqpGetQueue]): ChannelQueueMethodHelper {
    const [channel, queuePromise, queueName] = args.length === 1
        ? [args[0].channel, Promise.resolve(args[0]), args[0].name] as const
        : [args[0], args[0].getQueue(args[1], args[2]), args[1]] as const;
    let queue = args.length === 1 ? args[0] : undefined;
    return {
        defineNotification(options) {
            const { send, handle, encoder, sendOptions, consumeOptions, badRequest } = options;
            return stronglyType(send, handle, (send, handle) => ({
                async [send](message, options) {
                    using signal = getSignal(options);
                    const request = await encoder.encodeAsync(message);
                    queue ??= await queuePromise;
                    await queue.send(request, {
                        expiration: options?.ttl,
                        ...sendOptions?.(message, request),
                        signal
                    });
                },
                async [handle](handler) {
                    return await consumeWithoutReply(
                        queue ??= await queuePromise,
                        encoder,
                        handler,
                        badRequest,
                        consumeOptions
                    );
                }
            }));
        },
        defineRequest(options) {
            const { send, handle, requestEncoder, responseEncoder, sendOptions, replyOptions, consumeOptions, badRequest } = options;
            const replyTo = new ReplyTarget({ channel, queuePrefix: queueName });

            return stronglyType(send, handle, (send, handle) => ({
                async [send](message, options) {
                    using signal = getSignal(options);
                    const request = await requestEncoder.encodeAsync(message);
                    const response = await replyTo.getQueueResponse(queue ??= await queuePromise, request, {
                        expiration: options?.ttl,
                        ...sendOptions?.(message, request),
                        signal
                    });
                    return await responseEncoder.decodeAsync(response);
                },
                async [handle](handler) {
                    return await consumeWithReply(
                        queue ??= await queuePromise,
                        requestEncoder,
                        responseEncoder,
                        handler,
                        badRequest,
                        consumeOptions,
                        replyOptions
                    );
                },
                async [Symbol.asyncDispose]() {
                    await replyTo[Symbol.asyncDispose]();
                }
            }));
        }
    };
}

function stronglyType<
    Send extends PropertyKey,
    Handle extends PropertyKey,
    Request,
    Response,
    SendArgs extends readonly unknown[],
    HandleArgs extends readonly unknown[]
>(
    send: Send,
    handle: Handle,
    factory: (send: '$send', handle: '$handle') => AmqpChannelMethods<'$send', '$handle', Request, Response, SendArgs, HandleArgs>
): AmqpChannelMethods<Send, Handle, Request, Response, SendArgs, HandleArgs> {
    return factory(send as '$send', handle as '$handle') as never;
}

function getSignal(options?: SendOptions): AbortSignal & Disposable | undefined {
    if (options === undefined)
        return undefined;
    if (options.ttl === undefined) {
        if (options.signal === undefined)
            return undefined;
        return Object.assign(options.signal, { [Symbol.dispose]() { } });
    }

    const timeout = makeTimeoutSignal(options.ttl);
    if (options.signal === undefined)
        return timeout;

    const result = new AbortController();
    const timedOut = whenAborted(timeout, r => result.abort(r));
    const cancelled = whenAborted(options.signal, r => result.abort(r));
    return Object.assign(result.signal, {
        [Symbol.dispose]() {
            using _0 = timedOut;
            using _1 = cancelled;
        }
    });
}

function makeTimeoutSignal(timeout: number): AbortSignal & Disposable {
    const controller = new AbortController();
    const handle = usingTimeout(() => controller.abort(new Error(`Timed out after ${timeout}ms`)), timeout);
    return Object.assign(controller.signal, {
        [Symbol.dispose]() {
            using _0 = handle;
        }
    });
}

async function consumeTemporaryQueue(channel: AmqpChannel, queuePrefix: string, exchange: AmqpExchange, routingKey: string, consume: (queue: AmqpQueue) => Promise<AmqpConsumer>): Promise<AmqpConsumer> {
    const queue = await channel.getQueue(`${queuePrefix}.${randomUUID()}`, { autoDelete: true, exclusive: true });
    await queue.bind(exchange, routingKey);
    const consumer = await consume(queue);
    const baseDispose = consumer[Symbol.asyncDispose];
    consumer[Symbol.asyncDispose] = async () => {
        using _0 = queue;
        await baseDispose.call(consumer);
    };
    return consumer;
}

async function consumeWithReply<Request, Response>(
    queue: AmqpQueue,
    requestEncoder: AmqpEncoder<Request>,
    responseEncoder: AmqpEncoder<Response>,
    handler: (request: Request) => Awaitable<Response>,
    badRequest: undefined | ((error: unknown) => Response),
    consumeOptions: undefined | Omit<AmqpConsumeOptions, 'noAck'>,
    replyOptions: undefined | ((message: Response, encoded: AmqpMessage) => Omit<AmqpReplyOptions, 'replyTo'>)
): Promise<AmqpConsumer> {
    return await queue.consume(async message => {
        const response = await requestEncoder.decodeAsync(message)
            .then(handler, badRequest);
        const encoded = await responseEncoder.encodeAsync(response);
        await message.reply(encoded, replyOptions?.(response, encoded));
    }, { ...consumeOptions, noAck: false });
}

async function consumeWithoutReply<Request>(
    queue: AmqpQueue,
    requestEncoder: AmqpEncoder<Request>,
    handler: (request: Request) => Awaitable<void>,
    badRequest: undefined | ((error: unknown) => void),
    consumeOptions: undefined | Omit<AmqpConsumeOptions, 'noAck'>
): Promise<AmqpConsumer> {
    return await queue.consume(async message => {
        await requestEncoder.decodeAsync(message)
            .then(handler, badRequest);
    }, { ...consumeOptions, noAck: false });
}
