import { createHash, randomUUIDv7 } from 'node:crypto';

import { Codec } from '@blargbot/codec';
import { disposable, usingListener, whenAborted } from '@blargbot/util';
import type { ConfirmChannel, ConsumeMessage, MessageProperties, Options } from 'amqplib';

import type { AmqpConfirmChannel } from './Amqp.js';
import { AmqpRegistry } from './AmqpRegistry.js';

export function definePipeline<T>(name: string, codec: Codec<T>): RootPipelineBuilder<T> {
    return new PipelineBuilder({
        name,
        input: codec,
        dedupe: undefined,
        partitionBy: undefined,
        output: { kind: 'void' },
        topology: { kind: 'queue' }
    }) as RootPipelineBuilder<T>;
}

interface PipelineLike {
    send(...args: readonly never[]): unknown;
    handle(...args: readonly never[]): unknown;
    getInbox?(...args: readonly never[]): unknown;
    getPartitions?(...args: readonly never[]): unknown;
    [Symbol.asyncDispose](): PromiseLike<void>;
}
type CombinedPipelines<Pipelines extends Record<string, PipelineLike>> = Simplify<
    & AsyncDisposable
    & {
        [P in keyof Pipelines]: CombinedPipeline<Pipelines[P]>
    }
>
type CombinedPipeline<Pipeline extends PipelineLike> = Pipeline['send'] & Omit<Pipeline, typeof Symbol.asyncDispose | 'send'>
export function combinePipelines<const Pipelines extends Record<string, PipelineLike>>(pipelines: Pipelines, channel?: Disposable): CombinedPipelines<Pipelines>;
export function combinePipelines(pipelines: Record<string, PipelineLike>, channel?: Disposable): CombinedPipelines<typeof pipelines> {
    const scope = new AsyncDisposableStack();
    if (channel !== undefined)
        scope.use(channel);
    const result = {
        [Symbol.asyncDispose]() {
            return scope.disposeAsync();
        }
    } as Partial<CombinedPipelines<typeof pipelines>>;
    for (const name of Object.keys(pipelines)) {
        const pipeline = pipelines[name];
        const entry = pipeline.send.bind(pipeline) as CombinedPipeline<PipelineLike>;
        set(result, name, entry);
        set(entry, 'handle', pipeline.handle.bind(pipeline));
        const getInbox = pipeline.getInbox?.bind(pipeline);
        if (getInbox !== undefined)
            set(entry, 'getInbox', getInbox);
        const getPartitions = pipeline.getPartitions?.bind(pipeline);
        if (getPartitions !== undefined)
            set(entry, 'getPartitions', getPartitions);
    }
    return result as CombinedPipelines<typeof pipelines>;
}

interface KeyedPipelineLike<Key> {
    send(key: Key, ...args: readonly never[]): unknown;
    handle(key: Iterable<Key>, ...args: readonly never[]): unknown;
    getInbox?(name: string, key: Iterable<Partial<Key>>): unknown;
    getPartitions?(name: string, count: number, key: Iterable<Partial<Key>>): unknown;
    [Symbol.asyncDispose](): PromiseLike<void>;
}
type BoundKeyedPipeline<Pipeline extends KeyedPipelineLike<Key>, Key> = {
    send: Pipeline['send'] extends (key: Key, ...args: infer Args) => infer Result ? (this: void, ...args: Args) => Result : never;
    handle: Pipeline['handle'] extends (keys: Iterable<Key>, ...args: infer Args) => infer Result ? (this: void, ...args: Args) => Result : never;
    getInbox: Pipeline['getInbox'] extends (name: string, keys: Iterable<Key>) => infer Result ? (this: void, name: string) => Result : undefined;
    getPartitions: Pipeline['getPartitions'] extends (name: string, count: number, keys: Iterable<Key>) => infer Result ? (this: void, name: string, count: number) => Result : undefined;
    [Symbol.asyncDispose](): PromiseLike<void>;
}
export function bindPipeline<const Key, const Pipeline extends KeyedPipelineLike<Key>>(pipeline: Pipeline, key: Key): Simplify<BoundKeyedPipeline<Pipeline, Key>> {
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const { getInbox, getPartitions } = pipeline;
    return {
        send: pipeline.send.bind(pipeline, key),
        handle: pipeline.handle.bind(pipeline, [key]),
        getInbox: getInbox === undefined ? undefined : name => getInbox.call(pipeline, name, [key]),
        getPartitions: getPartitions === undefined ? undefined : (name, count) => getPartitions.call(pipeline, name, count, [key]),
        [Symbol.asyncDispose]: pipeline[Symbol.asyncDispose].bind(pipeline)
    } as BoundKeyedPipeline<Pipeline, Key>;
}
function set<Target extends object, Prop extends keyof Target>(target: Target, prop: Prop, value: Target[Prop]): void {
    Reflect.defineProperty(target, prop, { value, configurable: true, writable: true, enumerable: true });
}

interface PipelineBuilderState {
    readonly name: string;
    readonly input: Codec<unknown>;
    readonly output: { readonly kind: 'void'; } | { readonly kind: 'single' | 'multiple'; codec: Codec<unknown>; };
    readonly dedupe: undefined | { hash: DedupeBy<unknown>; cacheSize: number; cacheTTL: number; };
    readonly partitionBy: undefined | PartitionBy<unknown>;
    readonly topology: { readonly kind: 'queue' | 'fanout'; }
    | { readonly kind: 'direct'; readonly selector: KeyBy<unknown> | string; }
    | { readonly kind: 'topic'; readonly selector: FilterBy<unknown> | string[]; };
}

interface PipelineOptions {
    readonly prefetch?: number;
}

type AnyInbox = PipelineInbox<unknown> & RequestPipelineInbox<unknown, unknown> & StreamPipelineInbox<unknown, unknown>;
type AnyPartitions = PipelinePartitions<unknown> & RequestPipelinePartitions<unknown, unknown> & StreamPipelinePartitions<unknown, unknown>;

class PipelineBuilder {
    readonly #state: PipelineBuilderState;

    public constructor(state: PipelineBuilderState) {
        this.#state = state;
    }

    #derive(state: Partial<PipelineBuilderState>): PipelineBuilder {
        return new PipelineBuilder({
            ...this.#state,
            ...state
        });
    }

    public dedupeBy(hash: DedupeBy<unknown>, cache?: { size: number; ttl: number; }): PipelineBuilder {
        if (this.#state.dedupe !== undefined)
            throw new Error('dedupeBy has already been set.');
        return this.#derive({
            dedupe: { hash, cacheSize: cache?.size ?? 1000, cacheTTL: cache?.ttl ?? 1000 }
        });
    }

    public partitionBy(partition: PartitionBy<unknown>): PipelineBuilder {
        if (this.#state.partitionBy !== undefined)
            throw new Error('partitionBy has already been set.');
        return this.#derive({ partitionBy: partition });
    }

    public filteredBy(filter: FilterBy<unknown> | string[]): PipelineBuilder {
        switch (this.#state.topology.kind) {
            case 'queue':
                return this.#derive({ topology: { kind: 'topic', selector: filter } });
            case 'fanout':
            case 'direct':
                throw new Error(`Cannot filter a ${this.#state.topology.kind} pipeline`);
            case 'topic':
                throw new Error('This pipeline already has a filter set.');
        }
    }

    public keyedBy(key: KeyBy<unknown> | string): PipelineBuilder {
        switch (this.#state.topology.kind) {
            case 'queue':
                return this.#derive({ topology: { kind: 'direct', selector: key } });
            case 'fanout':
            case 'topic':
                throw new Error(`Cannot key a ${this.#state.topology.kind} pipeline`);
            case 'direct':
                throw new Error('This pipeline already has a key set.');
        }
    }

    public broadcast(): PipelineBuilder {
        switch (this.#state.topology.kind) {
            case 'queue':
                return this.#derive({ topology: { kind: 'fanout' } });
            case 'topic':
            case 'direct':
                throw new Error(`Cannot broadcast a ${this.#state.topology.kind} pipeline`);
            case 'fanout':
                throw new Error('This pipeline is already broadcasted.');
        }
    }

    public withReply(codec: Codec<unknown>): PipelineBuilder {
        switch (this.#state.output.kind) {
            case 'void':
                return this.#derive({ output: { kind: 'single', codec } });
            case 'single':
                throw new Error('This pipeline already has a reply type set.');
            case 'multiple':
                throw new Error('Cannot set the reply type of a stream pipeline.');
        }
    }

    public withStream(codec: Codec<unknown>): PipelineBuilder {
        switch (this.#state.output.kind) {
            case 'void':
                return this.#derive({ output: { kind: 'multiple', codec } });
            case 'multiple':
                throw new Error('This pipeline already has a stream type set.');
            case 'single':
                throw new Error('Cannot set the stream type of a reply pipeline.');
        }
    }

    public build(amqp: AmqpConfirmChannel, options: PipelineOptions): Pipeline {
        return new Pipeline(this.#state, amqp, options);
    }
}

type AnyHandler = (message: unknown, signal: AbortSignal) => unknown;
interface MessageKernel extends AsyncDisposable {
    send(args: unknown[]): unknown;
    consumer(channel: ConfirmChannel, handler: AnyHandler, signal: AbortSignal): Awaitable<MessageConsumer>;
}
interface MessageConsumer {
    handle(message: ConsumeMessage): Promise<void>;
}

type NormalizedHandleArgs = [keys: Iterable<unknown> | undefined, handler: AnyHandler];
type NormalizedSendArgs = [key: unknown, message: unknown, options: SendOptions | undefined];

class Pipeline {
    readonly #onChannel = new AmqpRegistry<ConfirmChannel>();
    readonly #children = new Set<AsyncDisposable>();
    readonly #readFrom: string;
    readonly #onConnected: Disposable;
    readonly #prefetch: number;
    readonly #kind: PipelineBuilderState['topology']['kind'];
    readonly #name: string;
    readonly #dedupe: PipelineBuilderState['dedupe'] | undefined;
    readonly #writeTo: string;
    readonly #input: Codec<unknown>;
    readonly #partitionBy: PartitionBy<unknown>;
    readonly #kernel: MessageKernel;
    readonly #lifetimes = new WeakMap<ConfirmChannel, AbortSignal>();
    readonly #routingKey: (value: unknown) => string;
    readonly #bindingsFor: (keys: Iterable<unknown> | undefined) => string[];
    readonly #handlerArgs: (args: unknown[]) => NormalizedHandleArgs;
    readonly #sendArgs: (args: unknown[]) => NormalizedSendArgs;

    public constructor(state: PipelineBuilderState, amqp: AmqpConfirmChannel, options?: PipelineOptions) {
        const { name, input, output, dedupe, partitionBy = () => randomUUIDv7(), topology } = state;
        const { prefetch = 10 } = options ?? {};
        this.#prefetch = prefetch;
        this.#kind = topology.kind;
        this.#name = name;
        this.#input = input;
        this.#partitionBy = partitionBy;
        this.#dedupe = dedupe;
        this.#readFrom = dedupe === undefined ? name : `${name}-deduped`;

        switch (topology.kind) {
            case 'queue':
                this.#handlerArgs = args => [undefined, args[0]] as NormalizedHandleArgs;
                this.#sendArgs = args => [undefined, args[0], args[1]] as NormalizedSendArgs;
                this.#bindingsFor = () => [''];
                if (dedupe === undefined) {
                    this.#writeTo = '';
                    this.#routingKey = () => name;
                } else {
                    this.#writeTo = name;
                    this.#routingKey = () => '';
                }
                break;
            case 'fanout':
                this.#writeTo = name;
                this.#handlerArgs = args => [undefined, args[0]] as NormalizedHandleArgs;
                this.#sendArgs = args => [undefined, args[0], args[1]] as NormalizedSendArgs;
                this.#routingKey = () => '';
                this.#bindingsFor = () => [''];
                break;
            case 'direct': {
                const selector = topology.selector;
                this.#writeTo = name;
                if (typeof selector === 'function') {
                    this.#handlerArgs = args => [args[0], args[1]] as NormalizedHandleArgs;
                    this.#sendArgs = args => [args[0], args[1], args[2]] as NormalizedSendArgs;
                    this.#routingKey = v => checkRoutingKeyLength(selector(v));
                    this.#bindingsFor = v => Array.from(v ?? [], selector);
                } else {
                    this.#handlerArgs = args => [undefined, args[0]] as NormalizedHandleArgs;
                    this.#sendArgs = args => [undefined, args[0], args[1]] as NormalizedSendArgs;
                    this.#routingKey = () => selector;
                    this.#bindingsFor = () => [selector];
                }
                break;
            }
            case 'topic': {
                const selector = topology.selector;
                this.#writeTo = name;
                if (typeof selector === 'function') {
                    this.#handlerArgs = args => [args[0], args[1]] as NormalizedHandleArgs;
                    this.#sendArgs = args => [args[0], args[1], args[2]] as NormalizedSendArgs;
                    this.#routingKey = v => topicKey(selector(v as never), false);
                    this.#bindingsFor = v => v === undefined ? ['#'] : Array.from(v, s => topicKey(selector(s as never), true));
                } else {
                    this.#handlerArgs = args => [undefined, args[0]] as NormalizedHandleArgs;
                    this.#sendArgs = args => [undefined, args[0], args[1]] as NormalizedSendArgs;
                    const key = topicKey(selector, false);
                    this.#routingKey = () => key;
                    this.#bindingsFor = () => [key];
                }
                break;
            }
        }

        switch (output.kind) {
            case 'void':
                this.#kernel = new Pipeline.#voidKernel(this);
                break;
            case 'single':
                this.#kernel = new Pipeline.#requestKernel(this, output.codec);
                break;
            case 'multiple':
                this.#kernel = new Pipeline.#streamKernel(this, output.codec);
                break;
        }

        this.#onConnected = amqp.onConnected((model, signal) => this.#connect(model, signal));
    }

    public send(...args: unknown[]): unknown {
        return this.#kernel.send(args);
    }

    public async handle(...args: unknown[]): Promise<AsyncDisposable> {
        const [keys, handler] = this.#handlerArgs(args);
        assertNotString(keys);
        if (this.#kind === 'queue')
            return this.#track(await this.#startConsumer(handler, () => this.#readFrom));

        const bindings = this.#bindingsFor(keys);
        return this.#track(await this.#startConsumer(handler, async channel => {
            const { queue } = await channel.assertQueue(`${this.#name}-handlers(${randomUUIDv7()})`, { exclusive: true, autoDelete: true });
            for (const binding of bindings)
                await channel.bindQueue(queue, this.#readFrom, binding);
            return queue;
        }));
    }

    public getInbox(inboxName: string, keys?: Iterable<unknown>): AnyInbox {
        assertNotString(keys);
        if (this.#kind === 'queue')
            throw new Error('Cannot get the inbox of a queue.');

        const queue = `${this.#name}-inbox-${inboxName}`;
        const bindings = this.#bindingsFor(keys);
        const assertion = new Pipeline.#assertion(this, async channel => {
            await channel.assertQueue(queue, { durable: true });
            for (const binding of bindings)
                await channel.bindQueue(queue, this.#readFrom, binding);
        });
        const lifetime = this.#track(assertion);

        return {
            assert: () => assertion.assert(),
            destroy: async () => {
                assertion.release();
                const { model } = await this.#onChannel.wait();
                await model.deleteQueue(queue);
            },
            handle: async (handler: AnyHandler) => {
                return this.#track(await this.#startConsumer(handler, async channel => {
                    await channel.assertQueue(queue, { durable: true }); // assert only, never bind
                    return queue;
                }));
            },
            [Symbol.asyncDispose]: () => lifetime[Symbol.asyncDispose]()
        };
    }

    public getPartitions(partitionsName: string, count: number, keys?: Iterable<unknown>): AnyPartitions {
        assertNotString(keys);
        if (this.#kind === 'queue')
            throw new Error('Cannot partition a queue.');

        const exchangeName = `${this.#name}-partitioned(${count})-${partitionsName}`;
        const partitionName = (id: number): string => `${this.#name}-partitioned(${id + 1}/${count})-${partitionsName}`;
        const bindings = this.#bindingsFor(keys);
        const assertion = new Pipeline.#assertion(this, async channel => {
            await channel.assertExchange(exchangeName, 'x-modulus-hash', {
                durable: true,
                arguments: { 'hash-header': 'x-partition-key' }
            });
            await Promise.all(Array.from({ length: count }, async (_, i) => {
                const queue = partitionName(i);
                await channel.assertQueue(queue, { durable: true });
                await channel.bindQueue(queue, exchangeName, '1'); // binding key is the weight
            }));
            // The binding between the source and the modulus exchange does any filtering.
            for (const binding of bindings)
                await channel.bindExchange(exchangeName, this.#readFrom, binding);
        });
        const lifetime = this.#track(assertion);

        return {
            count,
            assert: () => assertion.assert(),
            destroy: async () => {
                assertion.release();
                const { model } = await this.#onChannel.wait();
                await model.deleteExchange(exchangeName);
                await Promise.all(Array.from({ length: count }, async (_, i) => {
                    await model.deleteQueue(partitionName(i));
                }));
            },
            handle: async (partitionId: number, handler: AnyHandler) => {
                if (!Number.isInteger(partitionId) || partitionId < 0 || partitionId >= count)
                    throw new RangeError(`partitionId must be an integer in [0, ${count}).`);
                const queue = partitionName(partitionId);
                return this.#track(await this.#startConsumer(handler, async channel => {
                    await channel.assertQueue(queue, { durable: true }); // assert only, never bind
                    return queue;
                }));
            },
            [Symbol.asyncDispose]: () => lifetime[Symbol.asyncDispose]()
        };
    }

    async #connect(channel: ConfirmChannel, signal: AbortSignal): Promise<void> {
        this.#lifetimes.set(channel, signal);
        await channel.prefetch(this.#prefetch);
        if (this.#kind === 'queue')
            await channel.assertQueue(this.#readFrom, { durable: true });
        else
            await channel.assertExchange(this.#readFrom, this.#kind, { durable: true });

        if (this.#dedupe !== undefined) {
            await channel.assertExchange(this.#name, 'x-message-deduplication', {
                durable: true,
                arguments: {
                    'x-cache-size': this.#dedupe.cacheSize,
                    'x-cache-ttl': this.#dedupe.cacheTTL
                }
            });
            if (this.#kind === 'queue')
                await channel.bindQueue(this.#readFrom, this.#name, '');
            else
                await channel.bindExchange(this.#readFrom, this.#name, '');
        }

        await this.#onChannel.emit(channel, signal);
    }

    #lifetimeOf(channel: ConfirmChannel): AbortSignal {
        const lifetime = this.#lifetimes.get(channel);
        if (lifetime === undefined)
            throw new Error('The channel was not created by this pipeline.');
        return lifetime;
    }

    #perChannel<T>(cache: WeakMap<ConfirmChannel, Promise<T>>, channel: ConfirmChannel, attach: (lifetime: AbortSignal) => Promise<T>): Promise<T> {
        return cache.getOrInsertComputed(channel, () => {
            const attached = attach(this.#lifetimeOf(channel));
            attached.catch(() => {
                if (cache.get(channel) === attached)
                    cache.delete(channel);
            });
            return attached;
        });
    }

    #privateQueue(cache: WeakMap<ConfirmChannel, Promise<string>>, channel: ConfirmChannel, name: string, onMessage: (message: ConsumeMessage) => void): Promise<string> {
        return this.#perChannel(cache, channel, async lifetime => {
            const { queue } = await channel.assertQueue(`${this.#name}-${name}-handlers(${randomUUIDv7()})`, { exclusive: true, autoDelete: true });
            await channel.prefetch(this.#prefetch);
            const { consumerTag } = await channel.consume(queue, message => {
                if (message !== null)
                    onMessage(message);
            }, { noAck: true });
            whenAborted(lifetime, () => void channel.cancel(consumerTag).catch(noOp));
            return queue;
        });
    }

    #prepareSend(args: unknown[]): PreparedSend {
        const [key, message, options] = this.#sendArgs(args);
        const routingKey = this.#routingKey(key);
        const body = this.#input.encode(message);
        const headers: Record<string, string> = { 'x-partition-key': this.#partitionBy(message) };
        if (this.#dedupe !== undefined) {
            const hash = digest(this.#dedupe.hash(message));
            if (hash !== undefined)
                headers['x-deduplication-header'] = hash;
        }
        const base: Options.Publish = {
            persistent: true,
            headers,
            ...options?.expiry === undefined ? {} : { expiration: String(Math.max(0, msUntil(options.expiry))) }
        };
        return {
            options,
            post: (channel, extra) => publish(channel, this.#writeTo, routingKey, body, { ...base, ...extra })
        };
    }

    async #startConsumer(
        handler: AnyHandler,
        source: (channel: ConfirmChannel) => Awaitable<string>
    ): Promise<AsyncDisposable> {
        const first = Promise.withResolvers<void>();
        const inflight = new Set<Promise<void>>();

        const registration = this.#onChannel.register(async (channel, signal) => {
            try {
                const queue = await source(channel);
                const dispatcher = await this.#kernel.consumer(channel, handler, signal);
                await channel.prefetch(this.#prefetch);
                const { consumerTag } = await channel.consume(queue, message => {
                    if (message === null)
                        return;
                    const task = dispatcher.handle(message)
                        .catch(err => {
                            if (!channel.emit('handler-error', err))
                                throw err;
                        })
                        .finally(() => { inflight.delete(task); });
                    inflight.add(task);
                });
                whenAborted(signal, () => void channel.cancel(consumerTag).catch(noOp));
                first.resolve();
            } catch (error) {
                first.reject(error);
                throw error;
            }
        });

        try {
            await first.promise;
        } catch (error) {
            registration[Symbol.dispose]();
            throw error;
        }

        return {
            async [Symbol.asyncDispose]() {
                registration[Symbol.dispose]();
                await Promise.allSettled([...inflight]);
            }
        };
    }

    async #connectSender(options: SendOptions | undefined): Promise<{ channel: ConfirmChannel; signal: AbortSignal; }> {
        const { model, signal } = await this.#onChannel.wait(options?.signal);
        return { channel: model, signal: options?.signal === undefined ? signal : AbortSignal.any([signal, options.signal]) };
    }

    #track(inner: AsyncDisposable | Disposable): AsyncDisposableStack {
        const scope = new AsyncDisposableStack();
        scope.use(inner);
        this.#children.add(scope);
        scope.defer(() => void this.#children.delete(scope));
        return scope;
    }

    public async[Symbol.asyncDispose](): Promise<void> {
        await using scope = new AsyncDisposableStack();
        scope.use(this.#onConnected);
        scope.use(this.#kernel);
        for (const child of this.#children)
            scope.use(child);
    }

    static readonly #voidKernel = class VoidKernel implements MessageKernel {
        readonly #pipeline: Pipeline;
        readonly #message: Codec<unknown>;

        public constructor(pipeline: Pipeline) {
            this.#pipeline = pipeline;
            this.#message = pipeline.#input;
        }

        public async send(args: unknown[]): Promise<void> {
            const prepared = this.#pipeline.#prepareSend(args);
            const { channel, signal } = await this.#pipeline.#connectSender(prepared.options);
            signal.throwIfAborted();
            await prepared.post(channel);
        }

        public consumer(channel: ConfirmChannel, handler: AnyHandler, signal: AbortSignal): Awaitable<MessageConsumer> {
            return new VoidKernel.#consumer(channel, this, handler, signal);
        }

        public [Symbol.asyncDispose](): PromiseLike<void> {
            return Promise.resolve();
        }

        static readonly #consumer = class VoidConsumer implements MessageConsumer {
            readonly #channel: ConfirmChannel;
            readonly #kernel: VoidKernel;
            readonly #handler: AnyHandler;
            readonly #signal: AbortSignal;

            public constructor(channel: ConfirmChannel, kernel: VoidKernel, handler: AnyHandler, signal: AbortSignal) {
                this.#channel = channel;
                this.#kernel = kernel;
                this.#handler = handler;
                this.#signal = signal;
            }
            public async handle(message: ConsumeMessage): Promise<void> {
                try {
                    const result = await this.#handler(this.#kernel.#message.decode(message.content), this.#signal);
                    if (result !== false)
                        fireAndForget(() => this.#channel.ack(message));
                    else
                        fireAndForget(() => this.#channel.nack(message, false, true));
                } catch (error) {
                    nackFor(this.#channel, message, this.#signal);
                    throw error;
                }
            }
        };
    };

    static readonly #requestKernel = class RequestKernel implements MessageKernel {
        readonly #replyQueues = new WeakMap<ConfirmChannel, Promise<string>>();
        readonly #replies = new Map<string, PromiseWithResolvers<unknown>>();
        readonly #pipeline: Pipeline;
        readonly #response: Codec<unknown>;
        readonly #request: Codec<unknown>;

        public constructor(pipeline: Pipeline, response: Codec<unknown>) {
            this.#pipeline = pipeline;
            this.#request = pipeline.#input;
            this.#response = response;
        }

        public async send(args: unknown[]): Promise<unknown> {
            const prepared = this.#pipeline.#prepareSend(args);
            const { channel, signal } = await this.#pipeline.#connectSender(prepared.options);
            await using scope = new AsyncDisposableStack();

            const replyTo = await this.#pipeline.#privateQueue(this.#replyQueues, channel, 'replies', message => this.#onReply(message));

            const correlationId = randomUUIDv7();
            const reply = Promise.withResolvers<unknown>();
            reply.promise.catch(() => undefined);
            this.#replies.set(correlationId, reply);
            scope.defer(() => void this.#replies.delete(correlationId));
            scope.use(whenAborted(signal, reply.reject));

            await prepared.post(channel, { replyTo, correlationId });
            return await reply.promise;
        }

        #onReply(message: ConsumeMessage): void {
            const { correlationId, type } = message.properties as { [P in keyof MessageProperties]?: unknown };
            const pending = typeof correlationId === 'string' ? this.#replies.get(correlationId) : undefined;
            if (pending === undefined)
                return;

            try {
                switch (type) {
                    case 'resolve': return pending.resolve(this.#response.decode(message.content));
                    case 'reject': return pending.reject(decodeError(message.content));
                }
            } catch (error) {
                pending.reject(error);
            }
        }

        public consumer(channel: ConfirmChannel, handler: AnyHandler, signal: AbortSignal): Awaitable<MessageConsumer> {
            return new RequestKernel.#consumer(channel, this, handler, signal);
        }

        public [Symbol.asyncDispose](): Promise<void> {
            for (const pending of this.#replies.values())
                pending.reject(new Error('Pipeline was disposed.'));
            return Promise.resolve();
        }

        static readonly #consumer = class ReplyConsumer implements MessageConsumer {
            readonly #channel: ConfirmChannel;
            readonly #handler: AnyHandler;
            readonly #signal: AbortSignal;
            readonly #kernel: RequestKernel;

            public constructor(channel: ConfirmChannel, kernel: RequestKernel, handler: AnyHandler, signal: AbortSignal) {
                this.#channel = channel;
                this.#kernel = kernel;
                this.#handler = handler;
                this.#signal = signal;
            }

            public async handle(message: ConsumeMessage): Promise<void> {
                const { replyTo, correlationId } = message.properties as { replyTo?: unknown; correlationId?: unknown; };
                if (typeof replyTo !== 'string' || typeof correlationId !== 'string') {
                    fireAndForget(() => this.#channel.nack(message, false, false));
                    return;
                }

                let outcome: { type: 'resolve' | 'reject'; body: Uint8Array; };
                try {
                    const value = await this.#handler(this.#kernel.#request.decode(message.content), this.#signal);
                    outcome = { type: 'resolve', body: this.#kernel.#response.encode(value) };
                } catch (error) {
                    if (this.#signal.aborted) {
                        nackFor(this.#channel, message, this.#signal);
                        return;
                    }
                    outcome = { type: 'reject', body: encodeError(error) };
                }

                try {
                    await publish(this.#channel, '', replyTo, outcome.body, { correlationId, type: outcome.type });
                    fireAndForget(() => this.#channel.ack(message));
                } catch {
                    nackFor(this.#channel, message, this.#signal);
                }
            }
        };
    };

    static readonly #streamKernel = class StreamKernel implements MessageKernel {
        readonly #replyQueues = new WeakMap<ConfirmChannel, Promise<string>>(); // only touched by senders
        readonly #breakQueues = new WeakMap<ConfirmChannel, Promise<string>>(); // only touched by handlers
        readonly #pipeline: Pipeline;
        readonly #request: Codec<unknown>;
        readonly #emit: Codec<unknown>;
        readonly #replies = new Map<string, Mailbox<StreamEvent>>();
        readonly #streams = new Map<string, AbortController>();

        public constructor(pipeline: Pipeline, emit: Codec<unknown>) {
            this.#pipeline = pipeline;
            this.#emit = emit;
            this.#request = pipeline.#input;
        }

        public async* send(args: unknown[]): AsyncGenerator<unknown, void, void> {
            const prepared = this.#pipeline.#prepareSend(args);
            const { channel, signal } = await this.#pipeline.#connectSender(prepared.options);
            await using scope = new AsyncDisposableStack();

            const replyTo = await this.#pipeline.#privateQueue(this.#replyQueues, channel, 'stream', message => this.#onReply(message));

            const correlationId = randomUUIDv7();
            const mailbox = new Mailbox<StreamEvent>();
            const active = new Map<string, string>(); // handler id -> that handler's break queue
            this.#replies.set(correlationId, mailbox);
            scope.defer(() => void this.#replies.delete(correlationId));
            // Runs on completion, error, abort or early `break` from the consumer: tell any live handler to stop.
            // The messageId is what lets the handler's break consumer find the right stream.
            scope.defer(async () => void await Promise.allSettled(Array.from(active, ([handler, breakQueue]) =>
                publish(channel, '', breakQueue, new Uint8Array(), { correlationId, messageId: handler, type: 'break' })
            )));

            await prepared.post(channel, { replyTo, correlationId });

            for (; ;) {
                const event = await mailbox.take(signal);
                switch (event.kind) {
                    case 'ready':
                        active.set(event.handler, event.breakQueue);
                        break;
                    case 'yield':
                        yield event.value;
                        break;
                    case 'return':
                        active.delete(event.handler);
                        if (active.size === 0)
                            return;
                        break;
                    case 'throw':
                        throw event.error;
                }
            }
        }

        #onReply(message: ConsumeMessage): void {
            const correlationId: unknown = message.properties.correlationId;
            if (typeof correlationId === 'string')
                this.#replies.get(correlationId)?.push(readStreamEvent(this.#emit, message));
        }

        #onBreak(message: ConsumeMessage): void {
            const { correlationId, messageId } = message.properties as { [P in keyof MessageProperties]?: unknown };
            if (typeof correlationId === 'string' && typeof messageId === 'string')
                this.#streams.get(`${correlationId}_${messageId}`)?.abort(new Error('The stream was stopped by the requester.'));
        }

        public async consumer(channel: ConfirmChannel, handler: AnyHandler, signal: AbortSignal): Promise<MessageConsumer> {
            const breakQueue = await this.#pipeline.#privateQueue(this.#breakQueues, channel, 'break', message => this.#onBreak(message));
            return new StreamKernel.#consumer(channel, breakQueue, this, handler, signal);
        }

        public [Symbol.asyncDispose](): Promise<void> {
            for (const pending of this.#replies.values())
                pending.push({ kind: 'throw', handler: '', error: new Error('Pipeline was disposed.') });
            for (const stream of this.#streams.values())
                stream.abort(new Error('Pipeline was disposed.'));
            return Promise.resolve();
        }

        static readonly #consumer = class StreamConsumer implements MessageConsumer {
            readonly #channel: ConfirmChannel;
            readonly #breakQueue: string;
            readonly #kernel: StreamKernel;
            readonly #handler: AnyHandler;
            readonly #signal: AbortSignal;
            readonly #id: string;

            public constructor(channel: ConfirmChannel, breakQueue: string, kernel: StreamKernel, handler: AnyHandler, signal: AbortSignal) {
                this.#channel = channel;
                this.#breakQueue = breakQueue;
                this.#kernel = kernel;
                this.#handler = handler;
                this.#signal = signal;
                this.#id = randomUUIDv7();
            }

            public async handle(message: ConsumeMessage): Promise<void> {
                using ack = disposable.callback(() => fireAndForget(() => this.#channel.ack(message)));
                const { replyTo, correlationId } = message.properties as { replyTo?: unknown; correlationId?: unknown; };
                if (typeof replyTo !== 'string' || typeof correlationId !== 'string')
                    return;

                const send = (type: string, body: Uint8Array = new Uint8Array(), extra: Options.Publish = {}): Promise<void> =>
                    publish(this.#channel, '', replyTo, body, { correlationId, type, messageId: this.#id, ...extra });

                const stop = new AbortController();
                this.#kernel.#streams.set(`${correlationId}_${this.#id}`, stop);
                using _handle = disposable.callback(() => this.#kernel.#streams.delete(`${correlationId}_${this.#id}`));
                const handlerSignal = AbortSignal.any([this.#signal, stop.signal]);

                try {
                    const value = this.#kernel.#request.decode(message.content);
                    await send('ready', undefined, { replyTo: this.#breakQueue });
                    // Ack the message as soon as the ready is sent back.
                    ack[Symbol.dispose]();
                    const items = await this.#handler(value, handlerSignal) as Iterable<unknown> | AsyncIterable<unknown>;
                    for await (const item of items) {
                        if (handlerSignal.aborted)
                            break; // leaving the loop closes the iterator
                        await send('yield', this.#kernel.#emit.encode(item));
                    }
                    handlerSignal.throwIfAborted();
                    await send('return');
                } catch (error) {
                    // A requested break needs no reply: the requester has already stopped listening.
                    if (!stop.signal.aborted || this.#signal.aborted)
                        await send('throw', encodeError(error)).catch(() => undefined);
                }
            }
        };
    };

    static readonly #assertion = class Assertion {
        readonly #pipeline: Pipeline;
        readonly #declare: (channel: ConfirmChannel) => Promise<void>;
        readonly #lifetime = new DisposableStack();
        #scope?: Disposable;
        #ready?: Promise<void>;

        public constructor(pipeline: Pipeline, declare: (channel: ConfirmChannel) => Promise<void>) {
            this.#pipeline = pipeline;
            this.#declare = declare;
            this.#lifetime.defer(() => this.release());
        }

        public async assert(): Promise<void> {
            if (this.#lifetime.disposed)
                throw new Error('Assertion has been disposed.');

            if (this.#ready === undefined) {
                const ready = Promise.withResolvers<void>();
                const scope = this.#pipeline.#onChannel.register(async channel => {
                    try {
                        await this.#declare(channel); // re-runs on every reconnect
                        ready.resolve();
                    } catch (error) {
                        ready.reject(error);
                        throw error;
                    }
                });
                this.#scope = scope;
                this.#ready = ready.promise;
                ready.promise.catch(() => {
                    if (this.#scope === scope) {
                        this.release();
                    }
                });
            }
            return await this.#ready;
        }

        public release(): void {
            this.#scope?.[Symbol.dispose]();
            this.#scope = undefined;
            this.#ready = undefined;
        }

        public [Symbol.dispose](): void {
            this.#lifetime.dispose();
        }
    };
}

interface PreparedSend {
    readonly options: SendOptions | undefined;
    post(channel: ConfirmChannel, extra?: Options.Publish): Promise<void>;
}

function fireAndForget(action: () => void): void {
    try {
        action();
    } catch { /* channel closed; the broker will redeliver unacked messages */ }
}

/** If the handler was aborted (disposed / channel lost) the message is requeued, otherwise it is dropped (or dead-lettered). */
function nackFor(channel: ConfirmChannel, message: ConsumeMessage, signal: AbortSignal): void {
    fireAndForget(() => channel.nack(message, false, signal.aborted));
}

// ---- stream plumbing ------------------------------------------------------------------------

type StreamEvent =
    | { readonly kind: 'ready'; readonly handler: string; readonly breakQueue: string; }
    | { readonly kind: 'yield'; readonly handler: string; readonly value: unknown; }
    | { readonly kind: 'return'; readonly handler: string; }
    | { readonly kind: 'throw'; readonly handler: string; readonly error: unknown; };

function readStreamEvent(codec: Codec<unknown>, message: ConsumeMessage): StreamEvent {
    const { type, messageId, replyTo } = message.properties as { [P in keyof MessageProperties]?: unknown };
    const handler = String(messageId);
    try {
        switch (type) {
            case 'ready': return { kind: 'ready', handler, breakQueue: String(replyTo) };
            case 'yield': return { kind: 'yield', handler, value: codec.decode(message.content) };
            case 'return': return { kind: 'return', handler };
            case 'throw': return { kind: 'throw', handler, error: decodeError(message.content) };
            default: return { kind: 'throw', handler, error: new Error(`Unexpected stream message type '${String(type)}'.`) };
        }
    } catch (error) {
        return { kind: 'throw', handler, error };
    }
}

class Mailbox<T extends object> {
    readonly #items: T[] = [];
    #waiter?: PromiseWithResolvers<void>;

    public push(item: T): void {
        this.#items.push(item);
        this.#waiter?.resolve();
    }

    public async take(signal: AbortSignal): Promise<T> {
        for (; ;) {
            const item = this.#items.shift();
            if (item !== undefined)
                return item;
            signal.throwIfAborted();
            const waiter = this.#waiter = Promise.withResolvers<void>();
            using _ = whenAborted(signal, waiter.reject);
            await waiter.promise;
        }
    }
}

function assertNotString(value: unknown): void {
    if (typeof value === 'string')
        throw new Error('Keys must be an iterable object. If you intended to use the characters of the string, spread it into an array first.');
}

// ---- publishing & errors --------------------------------------------------------------------

/** Set while a channel's write buffer is full. Cleared by 'drain'; rejected if the channel closes first. */
const pendingDrain = new WeakMap<ConfirmChannel, Promise<void>>();
function waitForDrain(channel: ConfirmChannel): Promise<void> {
    return pendingDrain.getOrInsertComputed(channel, waitForDrainCore);
}
async function waitForDrainCore(channel: ConfirmChannel): Promise<void> {
    const pending = Promise.withResolvers<void>();
    using _drain = usingListener(channel, 'drain', pending.resolve);
    using _close = usingListener(channel, 'close', () => pending.reject(new Error('The channel closed before it drained.')));
    using _clean = disposable.callback(() => pendingDrain.delete(channel));
    await pending.promise;
}

async function publish(channel: ConfirmChannel, exchange: string, routingKey: string, body: Uint8Array, options: Options.Publish): Promise<void> {
    // Deliberately no `await` when nothing is pending, so the check and the publish below are atomic.
    for (let drain = pendingDrain.get(channel); drain !== undefined; drain = pendingDrain.get(channel))
        await drain;

    const confirm = Promise.withResolvers<void>();
    const flushed = channel.publish(
        exchange,
        routingKey,
        Buffer.from(body.buffer, body.byteOffset, body.byteLength),
        options,
        error => error !== null && error !== undefined ? confirm.reject(error) : confirm.resolve()
    );

    if (flushed)
        await confirm.promise;
    else
        await Promise.all([confirm.promise, waitForDrain(channel)]);
}

// ---- routing keys ---------------------------------------------------------------------------

const maxRoutingKeyBytes = 255;

function checkRoutingKeyLength(key: string): string {
    if (Buffer.byteLength(key) > maxRoutingKeyBytes)
        throw new RangeError(`The routing key is longer than ${maxRoutingKeyBytes} bytes.`);
    return key;
}

/**
 * Builds a topic key from filter segments. Each segment is escaped so it can never act as a delimiter or wildcard.
 * `undefined` segments become `*` in bindings (where they mean "anything") and are an error in routing keys.
 */
function topicKey(segments: ReadonlyArray<string | undefined>, allowUndefined: boolean): string {
    return checkRoutingKeyLength(segments.map((segment, index) => {
        if (segment !== undefined)
            return escapeSegment(segment);
        if (allowUndefined)
            return '*';
        throw new TypeError(`Segment ${index} of the filter is undefined, but every segment is required to send a message.`);
    }).join('.'));
}

const textEncoder = new TextEncoder();
/** Keeps `[A-Za-z0-9_-]`, percent-encodes every other UTF-8 byte, and encodes the empty string as a lone `%`. */
function escapeSegment(segment: string): string {
    if (segment.length === 0)
        return '%';
    return Array.from(textEncoder.encode(segment), byte => {
        const char = String.fromCharCode(byte);
        return /^[A-Za-z0-9_-]$/.test(char) ? char : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    }).join('');
}

/** The error a requester sees when the remote handler threw. */
export class RemoteError extends Error {
    public readonly remoteName: string;
    public readonly remoteStack: string | undefined;

    public constructor(message: string, remoteName = 'Error', remoteStack?: string) {
        super(message);
        this.name = 'RemoteError';
        this.remoteName = remoteName;
        this.remoteStack = remoteStack;
    }
}

const errorCodec = Codec.strictObject({
    name: Codec.string,
    message: Codec.string,
    stack: Codec.string.optional()
});

function encodeError(error: unknown): Uint8Array {
    const value = error instanceof Error
        ? { name: error.name, message: error.message, stack: error.stack }
        : { name: 'Error', message: String(error) };
    return errorCodec.encode(value);
}

function decodeError(content: ArrayBufferView): Error {
    try {
        const { name, message, stack } = errorCodec.decode(content);
        return new RemoteError(message, name, stack);
    } catch {
        return new RemoteError('Unknown remote error');
    }
}

function digest(hash: ArrayBufferView | undefined): string | undefined {
    if (hash === undefined || hash.byteLength === 0)
        return undefined;
    const x = createHash('sha1');
    x.update(new Uint8Array(hash.buffer, hash.byteOffset, hash.byteLength));
    return x.digest('hex');
}

function msUntil(timestamp: Temporal.Instant): number {
    return Math.ceil(
        Temporal.Now.instant()
            .until(timestamp)
            .total({ unit: 'milliseconds', relativeTo: Temporal.Now.zonedDateTimeISO() })
    );
}

export interface RootPipelineBuilder<T> extends PipelineBuilderType<{
    readonly input: T;
    readonly output: 'void';
    readonly deduped: false;
    readonly partitioned: false;
    readonly hasErrorPolicy: false;
    readonly kind: 'queue';
}> {
}

export interface PipelineConfig {
    readonly input: unknown;
    readonly output: 'void' | { single: unknown; } | { multiple: unknown; };
    readonly deduped: boolean;
    readonly partitioned: boolean;
    readonly hasErrorPolicy: boolean;
    readonly kind:
    | 'queue'
    | 'fanout'
    | 'keyed'
    | 'filtered'
    | { keyArg: unknown; }
    | { filterArg: unknown; };
}

export interface SendOptions {
    /** A signal used to abort the entire operation. */
    readonly signal?: AbortSignal;
    /** A timestamp for when the message should expire. For requests and streams, this only applies to the initial message. */
    readonly expiry?: Temporal.Instant;
}

type DedupeBy<T> = (message: T) => ArrayBufferView;
type PartitionBy<T> = (message: T) => string;
type KeyBy<T> = (key: T) => string;
type FilterBy<T> = (filter: Partial<T>) => ReadonlyArray<string | undefined>;
type Simplify<T> = { [P in keyof T]: T[P] } & {};
type Replace<T, K extends keyof T, V> = Omit<T, K> & Record<K, V>;

type SendReturnType<Config extends PipelineConfig>
    = [Config['output']] extends ['void'] ? Promise<void>
    : [Config['output']] extends [{ single: infer R; }] ? Promise<R>
    : [Config['output']] extends [{ multiple: infer R; }] ? AsyncIterable<R>
    : unknown;

type HandlerReturnType<Config extends PipelineConfig>
    = [Config['output']] extends ['void'] ? Awaitable<boolean | void>
    : [Config['output']] extends [{ single: infer R; }] ? Awaitable<R>
    : [Config['output']] extends [{ multiple: infer R; }] ? Awaitable<Iterable<R> | AsyncIterable<R>>
    : never;

type InboxType<Config extends PipelineConfig>
    = [Config['output']] extends ['void'] ? PipelineInbox<Config['input']>
    : [Config['output']] extends [{ single: infer R; }] ? RequestPipelineInbox<Config['input'], R>
    : [Config['output']] extends [{ multiple: infer R; }] ? StreamPipelineInbox<Config['input'], R>
    : never;

type PartitionsType<Config extends PipelineConfig>
    = [Config['output']] extends ['void'] ? PipelinePartitions<Config['input']>
    : [Config['output']] extends [{ single: infer R; }] ? RequestPipelinePartitions<Config['input'], R>
    : [Config['output']] extends [{ multiple: infer R; }] ? StreamPipelinePartitions<Config['input'], R>
    : never;

type DedupeBuilderMethods<Config extends PipelineConfig> = [Config['deduped']] extends [false] ? {
    dedupeBy(hash: DedupeBy<Config['input']>, cache?: { size: number; ttl: number; }): PipelineBuilderType<Replace<Config, 'deduped', true>>;
} : object

type PartitionBuilderMethods<Config extends PipelineConfig> = [Config['partitioned']] extends [false] ? {
    partitionBy(partition: PartitionBy<Config['input']>): PipelineBuilderType<Replace<Config, 'partitioned', true>>;
} : object

type QueueBuilderMembers<Config extends PipelineConfig> = [Config['kind']] extends ['queue'] ? {
    keyedBy<K>(key: (key: K) => string): PipelineBuilderType<Replace<Config, 'kind', { keyArg: K; }>>;
    keyedBy(key: string): PipelineBuilderType<Replace<Config, 'kind', 'keyed'>>;
    filteredBy<const K extends readonly [string, ...string[]]>(filter: K): PipelineBuilderType<Replace<Config, 'kind', 'filtered'>>;
    filteredBy<F>(filter: FilterBy<F>): PipelineBuilderType<Replace<Config, 'kind', { filterArg: F; }>>;
    broadcast(): PipelineBuilderType<Replace<Config, 'kind', 'fanout'>>;
} : object;

type QueueMembers<Config extends PipelineConfig> = [Config['kind']] extends ['queue'] ? {
    send(message: Config['input'], options?: SendOptions): SendReturnType<Config>;
    handle(handler: (message: Config['input'], signal: AbortSignal) => HandlerReturnType<Config>): Promise<AsyncDisposable>;
} : object;

type BroadcastMembers<Config extends PipelineConfig> = [Config['kind']] extends ['fanout'] | ['keyed'] | ['filtered'] ? {
    send(message: Config['input'], options?: SendOptions): SendReturnType<Config>;
    handle(handler: (message: Config['input'], signal: AbortSignal) => HandlerReturnType<Config>): Promise<AsyncDisposable>;

    getInbox(name: string): InboxType<Config>;
    getPartitions(name: string, count: number): PartitionsType<Config>;
} : object;

type KeyedMembers<Config extends PipelineConfig> = [Config['kind']] extends [{ keyArg: infer K; }] ? {
    send(key: K, message: Config['input'], options?: SendOptions): SendReturnType<Config>;
    handle(keys: Iterable<K> | undefined, handler: (message: Config['input'], signal: AbortSignal) => HandlerReturnType<Config>): Promise<AsyncDisposable>;

    getInbox(name: string, keys: Iterable<K> | undefined): InboxType<Config>;
    getPartitions(name: string, count: number, keys: Iterable<K> | undefined): PartitionsType<Config>;
} : object;

type FilteredMembers<Config extends PipelineConfig> = [Config['kind']] extends [{ filterArg: infer F; }] ? {
    send(filter: F, message: Config['input'], options?: SendOptions): SendReturnType<Config>;
    handle(filters: Iterable<Partial<F>> | undefined, handler: (message: Config['input'], signal: AbortSignal) => HandlerReturnType<Config>): Promise<AsyncDisposable>;

    getInbox(name: string, filters: Iterable<Partial<F>> | undefined): InboxType<Config>;
    getPartitions(name: string, count: number, filters: Iterable<Partial<F>> | undefined): PartitionsType<Config>;
} : object;

type VoidBuilderMethods<Config extends PipelineConfig> = [Config['output']] extends ['void'] ? {
    withReply<R>(codec: Codec<R>): PipelineBuilderType<Replace<Config, 'output', { single: R; }>>;
    withStream<R>(codec: Codec<R>, heartbeatInterval?: number): PipelineBuilderType<Replace<Config, 'output', { multiple: R; }>>;
} : object;

type PipelineBuilderType<Config extends PipelineConfig> = Simplify<
    & DedupeBuilderMethods<Config>
    & PartitionBuilderMethods<Config>
    & QueueBuilderMembers<Config>
    & VoidBuilderMethods<Config>
    & {
        build(amqp: AmqpConfirmChannel, options?: PipelineOptions): PipelineType<Config>;
    }
>;

type PipelineType<Config extends PipelineConfig> = Simplify<
    & QueueMembers<Config>
    & BroadcastMembers<Config>
    & KeyedMembers<Config>
    & FilteredMembers<Config>
    & AsyncDisposable
>;

export { PipelineType as Pipeline, PipelineBuilderType as PipelineBuilder };

export interface PipelineInbox<T> extends AsyncDisposable {
    assert(): Promise<void>;
    destroy(): Promise<void>;

    handle(handler: (message: T, signal: AbortSignal) => Awaitable<boolean | void>): Promise<AsyncDisposable>;
}

export interface RequestPipelineInbox<T, R> extends AsyncDisposable {
    assert(): Promise<void>;
    destroy(): Promise<void>;

    handle(handler: (message: T, signal: AbortSignal) => Awaitable<R>): Promise<AsyncDisposable>;
}

export interface StreamPipelineInbox<T, R> extends AsyncDisposable {
    assert(): Promise<void>;
    destroy(): Promise<void>;

    handle(handler: (message: T, signal: AbortSignal) => Awaitable<Iterable<R> | AsyncIterable<R>>): Promise<AsyncDisposable>;
}

export interface PipelinePartitions<T> extends AsyncDisposable {
    readonly count: number;
    assert(): Promise<void>;
    destroy(): Promise<void>;
    handle(partitionId: number, handler: (message: T, signal: AbortSignal) => Awaitable<boolean | void>): Promise<AsyncDisposable>;
}

export interface RequestPipelinePartitions<T, R> extends AsyncDisposable {
    readonly count: number;
    assert(): Promise<void>;
    destroy(): Promise<void>;
    handle(partitionId: number, handler: (message: T, signal: AbortSignal) => Awaitable<R>): Promise<AsyncDisposable>;
}

export interface StreamPipelinePartitions<T, R> extends AsyncDisposable {
    readonly count: number;
    assert(): Promise<void>;
    destroy(): Promise<void>;
    handle(partitionId: number, handler: (message: T, signal: AbortSignal) => Awaitable<Iterable<R> | AsyncIterable<R>>): Promise<AsyncDisposable>;
}

function noOp(): void {
    // NO-OP
}
