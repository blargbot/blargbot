import { disposable } from '@blargbot/util';
import type { AsyncMessage, Cmd, ConnectionOptions, Consumer, ConsumerProps, Envelope, MethodParams, Publisher, PublisherProps, ReturnedMessage, RPCClient, RPCProps } from 'rabbitmq-client';
import { Connection, ConsumerStatus } from 'rabbitmq-client';

export * from './methods.js';

export type {
    ConnectionOptions as AmqpOptions,
    Envelope as AmqpSendOptions,
    PublisherProps as AmqpPublisherOptions,
    ReturnedMessage as AmqpReturnedMessage,
    RPCProps as AmqpRpcProps
};

/* eslint-disable @typescript-eslint/naming-convention */
const ACK = Symbol('AmqpHandlerResult.ACK');
const NACK = Symbol('AmqpHandlerResult.NACK');
const DROP = Symbol('AmqpHandlerResult.DROP');
const REQUEUE = Symbol('AmqpHandlerResult.REQUEUE');
const AmqpHandlerResult = Object.freeze({ ACK, NACK, DROP, REQUEUE });
type AmqpHandlerResult = typeof AmqpHandlerResult[keyof typeof AmqpHandlerResult];
export { AmqpHandlerResult };
/* eslint-enable @typescript-eslint/naming-convention */

export interface AmqpRetryInfo {
    readonly message: AsyncMessage;
    readonly retry: number;
    readonly maxRetries: number;
    readonly error?: unknown;
}

export interface AmqpRetryOptions {
    maxRetries?: number;
    delay?: number;
    header?: string;
    queueGrace?: number;
    queueLifetime?: number;
    queueMargin?: number;
    onRetry?: (info: AmqpRetryInfo) => void;
    onExhausted?: (info: AmqpRetryInfo) => void;
    onError?: (error: unknown, info: AmqpRetryInfo) => void;
}

export interface AmqpConsumerOptions extends Omit<ConsumerProps, 'requeue'> {
    retry?: AmqpRetryOptions | 'always' | false;
}

export interface AmqpMessage extends Omit<AsyncMessage, 'body'> {
}

export interface AmqpHandler {
    (msg: AsyncMessage, reply: (body: ArrayBufferView, envelope?: Envelope) => Promise<void>): Awaitable<AmqpHandlerResult | void>;
}

export interface AmqpPartitionOptions {
    exchange: Omit<MethodParams[Cmd.ExchangeDeclare], 'type'>;
    queues: Array<MethodParams[Cmd.QueueDeclare] & { queue: string; weight?: number; }>;
    exchanges?: Array<MethodParams[Cmd.ExchangeDeclare]>;
    exchangeBindings?: Array<MethodParams[Cmd.ExchangeBind]>;
}

export interface AmqpConsumerOnlyOptions extends Omit<AmqpConsumerOptions, 'queue' | 'queueOptions' | 'exchanges' | 'queueBindings' | 'exchangeBindings'> {

}

export interface AmqpEnvelopeOnlyOptions extends Pick<Envelope, 'expiration' | 'appId' | 'clusterId' | 'userId' | 'durable' | 'headers' | 'immediate' | 'messageId' | 'priority' | 'timestamp' | 'type'> {

}

export interface AmqpPartitionConsumerOptions extends AmqpConsumerOnlyOptions {

}

export class AmqpConnection implements AsyncDisposable {
    readonly #impl: Connection;
    readonly #track = disposable.asyncTracker();

    public get raw(): Connection {
        return this.#impl;
    }

    public constructor(options: ConnectionOptions) {
        this.#impl = new Connection(options);
    }

    public catch(handler: (error: unknown) => void): Disposable {
        const stack = new DisposableStack();
        const cb = (e: unknown): void => handler(e);
        this.#impl.on('error', cb);
        stack.defer(() => this.#impl.off('error', cb));
        return stack;
    }

    public createPublisher(props?: PublisherProps): AmqpPublisher {
        const impl = this.#impl.createPublisher(props);
        return this.#track(new AmqpPublisher(impl));
    }

    public createConsumer(options: AmqpConsumerOptions, handler: AmqpHandler): AmqpConsumer {
        const { retry = {}, ...props } = options;
        const durable = props.queueOptions?.durable ?? (props.queue ?? '') !== '';
        const retrier = typeof retry === 'object'
            ? new Retrier(this, () => impl.queue, durable, retry)
            : undefined;

        const impl: Consumer = this.#impl.createConsumer({ ...props, requeue: retry === 'always' }, async (msg, reply) => {
            let result: AmqpHandlerResult | void;
            try {
                result = await handler(msg, (body, envelope) => reply(Buffer.from(body.buffer, body.byteOffset, body.byteLength), envelope));
            } catch (error) {
                this.#impl.emit('error', error);
                if (retrier === undefined)
                    throw error;
                return toStatus(await retrier.retry(msg, error));
            }

            if (retrier !== undefined && result === REQUEUE)
                return toStatus(await retrier.retry(msg, undefined));

            return toStatus(result);
        });
        return this.#track(new AmqpConsumer(impl, retrier));
    }

    public createRPCClient(props?: RPCProps): AmqpRPCClient {
        const impl = this.#impl.createRPCClient(props);
        return this.#track(new AmqpRPCClient(impl));
    }

    public createPartition(options: AmqpPartitionOptions): AmqpPartition {
        return this.#track(new AmqpPartition(this, options));
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        await using stack = new AsyncDisposableStack();
        stack.defer(() => this.#impl.close());
        stack.use(this.#track);
    }
}

function toStatus(result: AmqpHandlerResult | void): ConsumerStatus {
    switch (result) {
        case NACK: return ConsumerStatus.NACK;
        case DROP: return ConsumerStatus.DROP;
        case REQUEUE: return ConsumerStatus.REQUEUE;
        default: return ConsumerStatus.ACK;
    }
}

const maxQueueTtl = 2 ** 32 - 1;

class Retrier implements AsyncDisposable {
    readonly #stack = new AsyncDisposableStack();
    readonly #connection: AmqpConnection;
    readonly #publisher: AmqpPublisher;
    readonly #getQueue: () => string | undefined;
    readonly #durable: boolean;
    readonly #maxRetries: number;
    readonly #delay: number;
    readonly #header: string;
    readonly #options: AmqpRetryOptions;
    readonly #redeclareBelow: number;
    readonly #expires: number;
    #declared: { queue: string; at: number; } | undefined;
    #declaring: { queue: string; promise: Promise<void>; } | undefined;

    readonly #invalidate = (): void => { this.#declared = undefined; };

    public constructor(connection: AmqpConnection, getQueue: () => string | undefined, durable: boolean, options: AmqpRetryOptions) {
        const {
            maxRetries = 3,
            delay = 5_000,
            queueGrace = 10_000,
            queueLifetime = 3,
            queueMargin = 5_000
        } = options;

        assertNonNegativeInteger(maxRetries, 'maxRetries');
        assertNonNegativeInteger(delay, 'delay');
        assertNonNegativeInteger(queueGrace, 'queueGrace');
        assertNonNegativeInteger(queueMargin, 'queueMargin');
        assertNonNegative(queueLifetime, 'queueLifetime');

        const expires = Math.ceil(Math.max(queueGrace, queueLifetime * delay));
        if (delay > 0 && (expires <= delay + queueMargin || expires > maxQueueTtl))
            throw new RangeError(
                `Retry queue lifetime (${expires}ms) must be greater than delay + queueMargin (${delay + queueMargin}ms) and at most ${maxQueueTtl}ms.`
            );

        this.#connection = connection;
        this.#getQueue = getQueue;
        this.#durable = durable;
        this.#maxRetries = maxRetries;
        this.#delay = delay;
        this.#header = options.header ?? 'x-retry-count';
        this.#options = options;
        this.#redeclareBelow = delay + queueMargin;
        this.#expires = expires;
        this.#publisher = this.#stack.use(connection.createPublisher({ confirm: true, maxAttempts: 3 }));
        connection.raw.on('connection', this.#invalidate);
        this.#stack.defer(() => void connection.raw.off('connection', this.#invalidate));
    }

    public async retry(msg: AsyncMessage, error: unknown): Promise<AmqpHandlerResult> {
        const retry = readRetryCount(msg.headers, this.#header) + 1;
        const info: AmqpRetryInfo = { message: msg, retry, maxRetries: this.#maxRetries, error };

        if (retry > this.#maxRetries) {
            Promise.try(() => this.#options.onExhausted?.(info)).catch(() => { });
            return DROP;
        }

        Promise.try(() => this.#options.onRetry?.(info)).catch(() => { });
        try {
            const queue = this.#getQueue();
            if (queue === undefined || queue === '')
                throw new Error('Cannot retry because the consumer has no active queue.');

            const target = this.#delay > 0 ? await this.#ensureRetryQueue(queue) : queue;

            await this.#publisher.send(msg.rawBody, {
                exchange: '',
                routingKey: target,
                contentType: msg.contentType,
                contentEncoding: msg.contentEncoding,
                correlationId: msg.correlationId,
                replyTo: msg.replyTo,
                messageId: msg.messageId,
                type: msg.type,
                appId: msg.appId,
                priority: msg.priority,
                timestamp: msg.timestamp,
                durable: msg.durable,
                headers: { ...withoutDeathHeaders(msg.headers), [this.#header]: retry }
            });
            return ACK;
        } catch (err) {
            Promise.try(() => this.#options.onError?.(err, info)).catch(() => { });
            return REQUEUE;
        }
    }

    async #ensureRetryQueue(queue: string): Promise<string> {
        const retryQueue = retryQueueName(queue);

        if (this.#declared?.queue === queue) {
            const remaining = this.#expires - (performance.now() - this.#declared.at);
            if (remaining >= this.#redeclareBelow)
                return retryQueue;
        }

        let declaring = this.#declaring;
        if (declaring?.queue !== queue) {
            const promise: Promise<void> = this.#declare(queue, retryQueue).finally(() => {
                if (this.#declaring?.promise === promise)
                    this.#declaring = undefined;
            });
            declaring = this.#declaring = { queue, promise };
        }

        await declaring.promise;
        return retryQueue;
    }

    async #declare(queue: string, retryQueue: string): Promise<void> {
        const at = performance.now();
        await this.#connection.raw.queueDeclare({
            queue: retryQueue,
            durable: this.#durable,
            arguments: {
                'x-message-ttl': this.#delay,
                'x-expires': this.#expires,
                'x-dead-letter-exchange': '',
                'x-dead-letter-routing-key': queue
            }
        });
        this.#declared = { queue, at };
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        await this.#stack.disposeAsync();
    }
}

function assertNonNegativeInteger(value: number, name: string): void {
    if (!Number.isInteger(value) || value < 0)
        throw new RangeError(`${name} must be a non-negative integer.`);
}

function assertNonNegative(value: number, name: string): void {
    if (!Number.isFinite(value) || value < 0)
        throw new RangeError(`${name} must be a non-negative number.`);
}

function readRetryCount(headers: AsyncMessage['headers'], header: string): number {
    if (headers === undefined)
        return 0;

    const value: unknown = headers[header];
    const count = typeof value === 'bigint' ? Number(value) : value;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
        return 0;

    return count;
}

function retryQueueName(queue: string): string {
    return queue.startsWith('amq.') ? `retry.${queue}` : `${queue}.retry`;
}

function withoutDeathHeaders(headers: AsyncMessage['headers']): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(headers ?? {})) {
        if (key !== 'x-death' && !key.startsWith('x-first-death-') && !key.startsWith('x-last-death-'))
            result[key] = value;
    }
    return result;
}

export type { AmqpConsumer };
class AmqpConsumer implements AsyncDisposable {
    readonly #stack = new AsyncDisposableStack();
    readonly #impl: Consumer;

    public constructor(impl: Consumer, retrier?: AsyncDisposable) {
        this.#impl = impl;
        if (retrier !== undefined)
            this.#stack.use(retrier);
        this.#stack.defer(() => this.#impl.close());
    }

    public catch(handler: (error: unknown) => void): Disposable {
        const stack = new DisposableStack();
        const cb = (e: unknown): void => handler(e);
        this.#impl.on('error', cb);
        stack.defer(() => this.#impl.off('error', cb));
        return stack;
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        await this.#stack.disposeAsync();
    }
}

export type { AmqpPublisher };
class AmqpPublisher implements AsyncDisposable {
    readonly #stack = new AsyncDisposableStack();
    readonly #impl: Publisher;

    public constructor(impl: Publisher) {
        this.#impl = impl;
        this.#stack.defer(() => this.#impl.close());
    }

    public catch(handler: (failedMessage: ReturnedMessage) => void): Disposable {
        const stack = new DisposableStack();
        const cb = (message: ReturnedMessage): void => handler(message);;
        this.#impl.on('basic.return', cb);
        stack.defer(() => this.#impl.off('basic.return', cb));
        return stack;
    }

    public async send(message: ArrayBufferView, envelope: Envelope = {}): Promise<void> {
        this.#checkDisposed();
        await this.#impl.send(envelope, Buffer.from(message.buffer, message.byteOffset, message.byteLength));
    }

    #checkDisposed(): void {
        if (this.#stack.disposed)
            throw new Error('Cannot access a disposed AmqpPublisher.');
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        await this.#stack.disposeAsync();
    }
}

export type { AmqpRPCClient };
class AmqpRPCClient implements AsyncDisposable {
    readonly #stack = new AsyncDisposableStack();
    readonly #impl: RPCClient;

    public constructor(impl: RPCClient) {
        this.#impl = impl;
        this.#stack.defer(() => this.#impl.close());
    }

    public async send(message: ArrayBufferView, envelope: Envelope = {}): Promise<AsyncMessage> {
        this.#checkDisposed();
        return await this.#impl.send(envelope, Buffer.from(message.buffer, message.byteOffset, message.byteLength));
    }

    #checkDisposed(): void {
        if (this.#stack.disposed)
            throw new Error('Cannot access a disposed AmqpRPCClient.');
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        await this.#stack.disposeAsync();
    }
}

export type { AmqpPartition };
class AmqpPartition implements AsyncDisposable {
    readonly #stack = new AsyncDisposableStack();
    readonly #track = this.#stack.use(disposable.asyncTracker());
    readonly #connection: AmqpConnection;
    readonly #options: AmqpPartitionOptions;
    #operation: Promise<void> = Promise.resolve();

    public constructor(connection: AmqpConnection, options: AmqpPartitionOptions) {
        if (options.queues.length === 0)
            throw new Error('Partitions cannot be empty.');
        for (const { queue, weight = 1 } of options.queues) {
            if (!Number.isInteger(weight) || weight < 1)
                throw new RangeError(`Weight for queue '${queue}' must be a positive integer.`);
        }
        this.#connection = connection;
        this.#options = options;
        this.#stack.defer(() => this.#operation);
    }

    public assert(): Promise<void> {
        this.#checkDisposed();
        return this.#enqueue(() => this.#assertTopology());
    }

    public destroy(): Promise<void> {
        this.#checkDisposed();
        return this.#enqueue(() => this.#destroyTopology());
    }

    public consume(
        partitionId: number,
        handler: AmqpHandler,
        props: AmqpPartitionConsumerOptions = {}
    ): AmqpConsumer {
        this.#checkDisposed();
        const { queues } = this.#options;
        if (!Number.isInteger(partitionId) || partitionId < 0 || partitionId >= queues.length)
            throw new RangeError(`partitionId must be an integer in [0, ${queues.length}).`);

        const { queue, weight: _, ...options } = queues[partitionId];
        return this.#track(this.#connection.createConsumer(
            {
                ...props,
                queue: queue,
                queueOptions: options,
                exchanges: undefined,
                exchangeBindings: undefined,
                queueBindings: undefined
            },
            handler
        ));
    }

    #enqueue(operation: () => Promise<void>): Promise<void> {
        const result = this.#operation.then(operation);
        this.#operation = result.catch(() => undefined);
        return result;
    }

    async #assertTopology(): Promise<void> {
        const { raw } = this.#connection;
        const { exchange, exchanges = [], exchangeBindings = [], queues } = this.#options;

        await raw.exchangeDeclare({ ...exchange, type: 'x-consistent-hash' });
        for (const exchange of exchanges)
            await raw.exchangeDeclare(exchange);
        for (const { weight: _, ...queue } of queues)
            await raw.queueDeclare(queue);
        for (const binding of exchangeBindings)
            await raw.exchangeBind(binding);
        for (const { queue, weight = 1 } of queues)
            await raw.queueBind({ exchange: exchange.exchange, queue, routingKey: String(weight) });
    }

    async #destroyTopology(): Promise<void> {
        this.#checkDisposed();
        const { raw } = this.#connection;
        const { exchange, queues } = this.#options;

        await this.#track[Symbol.asyncDispose]();

        await raw.exchangeDelete({ exchange: exchange.exchange });
        for (const { queue } of queues)
            await raw.queueDelete({ queue });
    }

    #checkDisposed(): void {
        if (this.#stack.disposed)
            throw new Error('Cannot access a disposed AmqpPartition.');
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        await this.#stack.disposeAsync();
    }
}
