import type { Codec } from '@blargbot/codec';
import { Callable, disposable } from '@blargbot/util';
import type { Envelope, PublisherProps, RPCProps } from 'rabbitmq-client';

import type { AmqpConnection, AmqpConsumer, AmqpConsumerOnlyOptions, AmqpConsumerOptions, AmqpEnvelopeOnlyOptions, AmqpMessage, AmqpPublisher, AmqpRPCClient } from './index.js';
import { AmqpHandlerResult } from './index.js';

type RejectResult = Exclude<AmqpHandlerResult, typeof AmqpHandlerResult.ACK>;
export type AmqpConsumerTargetOptions = Omit<AmqpConsumerOptions, keyof AmqpConsumerOnlyOptions>;
export type AmqpEnvelopeTargetOptions = Omit<Envelope, keyof AmqpEnvelopeOnlyOptions>;

export interface AmqpNotificationMethodOptions<
    Message,
    SendArgs extends readonly unknown[] = [],
    HandleArgs extends readonly unknown[] = []
> {
    codec: Codec<Message>;
    publisher?: PublisherProps;
    envelope: (...args: [...SendArgs, message: Message]) => Envelope | undefined;
    consumer: (...args: HandleArgs) => AmqpConsumerTargetOptions;
}

export class AmqpNotificationMethod<
    Message,
    SendArgs extends readonly unknown[] = [],
    HandleArgs extends readonly unknown[] = []
> extends Callable<(...args: [...SendArgs, message: Message]) => Promise<void>> implements AsyncDisposable {
    readonly #publisher: AmqpPublisher;
    readonly #amqp: AmqpConnection;
    readonly #track = disposable.asyncTracker();
    readonly #codec: Codec<Message>;
    readonly #consumer: (...args: HandleArgs) => AmqpConsumerTargetOptions;
    readonly #envelope: (...args: [...SendArgs, message: Message]) => Envelope | undefined;

    public constructor(amqp: AmqpConnection, options: AmqpNotificationMethodOptions<Message, SendArgs, HandleArgs>) {
        super((...args) => this.#send(...args));

        const { codec, publisher, envelope, consumer } = options;

        this.#amqp = amqp;
        this.#codec = codec;
        this.#consumer = typeof consumer === 'function' ? consumer : () => consumer;
        this.#envelope = typeof envelope === 'function' ? envelope : () => envelope;
        this.#publisher = amqp.createPublisher(publisher);
    }

    async #send(...args: [...SendArgs, message: Message]): Promise<void> {
        await this.#publisher.send(
            this.#codec.encode(args.at(-1) as Message),
            this.#envelope(...args)
        );
    }

    public handle(...args: [...HandleArgs, handler: (message: Message, amqp: AmqpMessage) => Awaitable<AmqpHandlerResult | void>, options?: AmqpConsumerOnlyOptions]): AmqpConsumer {
        const [consumerArgs, handler, options] = splitHandlerArgs(args);
        return this.#track(this.#amqp.createConsumer(
            {
                ...options,
                ...this.#consumer(...consumerArgs)
            },
            message => handler(this.#codec.decode(message.rawBody), message))
        );
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        await using scope = new AsyncDisposableStack();
        scope.use(this.#publisher);
        scope.use(this.#track);
    }
}

export interface AmqpRequestMethodOptions<
    Request,
    Response,
    SendArgs extends readonly unknown[] = [],
    HandleArgs extends readonly unknown[] = []
> {
    request: Codec<Request>;
    response: Codec<Response>;
    rpc?: RPCProps;
    envelope: (...args: [...SendArgs, message: NoInfer<Request>]) => Envelope | undefined;
    consumer: (...args: HandleArgs) => AmqpConsumerTargetOptions;
}

export class AmqpRequestMethod<
    Request,
    Response,
    SendArgs extends readonly unknown[] = [],
    HandleArgs extends readonly unknown[] = []
> extends Callable<(...args: [...SendArgs, request: Request]) => Promise<Response>> implements AsyncDisposable {
    readonly #rpc: AmqpRPCClient;
    readonly #amqp: AmqpConnection;
    readonly #track = disposable.asyncTracker();
    readonly #request: Codec<Request>;
    readonly #response: Codec<Response>;
    readonly #envelope: (...args: [...SendArgs, message: Request]) => Envelope | undefined;
    readonly #consumer: (...args: HandleArgs) => AmqpConsumerTargetOptions;

    public constructor(amqp: AmqpConnection, options: AmqpRequestMethodOptions<Request, Response, SendArgs, HandleArgs>) {
        super((...args) => this.#send(...args));

        const { request, response, consumer, envelope, rpc } = options;

        this.#amqp = amqp;
        this.#request = request;
        this.#response = response;
        this.#consumer = typeof consumer === 'function' ? consumer : () => consumer;
        this.#envelope = typeof envelope === 'function' ? envelope : () => envelope;
        this.#rpc = amqp.createRPCClient(rpc);
    }

    async #send(...args: [...SendArgs, request: Request]): Promise<Response> {
        const result = await this.#rpc.send(
            this.#request.encode(args.at(-1) as Request),
            this.#envelope(...args)
        );
        return this.#response.decode(result.rawBody);
    }

    public handle(...args: [...HandleArgs, handler: (request: Request, amqp: AmqpMessage) => Awaitable<RejectResult | Response>, options?: AmqpConsumerOnlyOptions]): AmqpConsumer {
        const [consumerArgs, handler, options] = splitHandlerArgs(args);
        return this.#track(this.#amqp.createConsumer({
            ...options,
            ...this.#consumer(...consumerArgs)
        }, (message, reply) => {
            const result = handler(this.#request.decode(message.rawBody), message);
            return then(result, result => {
                switch (result) {
                    case AmqpHandlerResult.DROP:
                    case AmqpHandlerResult.NACK:
                    case AmqpHandlerResult.REQUEUE:
                        return result as AmqpHandlerResult;
                    default:
                        return reply(this.#response.encode(result))
                            .then(() => AmqpHandlerResult.ACK);
                }
            });
        }));
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        await using scope = new AsyncDisposableStack();
        scope.use(this.#rpc);
        scope.use(this.#track);
    }
}

function then<T, R>(value: Awaitable<T>, cb: (value: T) => Awaitable<R>): Awaitable<R> {
    if (typeof value === 'object' && value !== null && 'then' in value && typeof value.then === 'function')
        return value.then(cb);
    return cb(value as T);
}

function splitHandlerArgs<
    T extends readonly unknown[],
    Handler extends (...args: never) => unknown,
    Options
>(args: [...T, Handler, Options?]): [[...T], Handler, Options | undefined]
function splitHandlerArgs(args: readonly unknown[]): [readonly unknown[], unknown, unknown] {
    const remain = [...args];
    let h = remain.pop()! as unknown;
    let o = undefined;
    if (typeof h !== 'function') {
        o = h;
        h = remain.pop()!;
    }

    return [remain, h, o];
}
