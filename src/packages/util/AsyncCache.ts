export interface AsyncCacheOptions<Key, Value> {
    resolve: (key: Key) => Awaitable<Value>;
    dispose?: (key: Key, value: Value) => Awaitable<void>;
    ttl: number;
    sweepInterval: number;
}

interface Entry<Value> {
    timestamp: number;
    hasValue: boolean;
    value?: Value;
    promise?: Promise<Value>;
}

export class AsyncCache<Key, Value> implements AsyncDisposable {
    readonly #resolve: (key: Key) => Awaitable<Value>;
    readonly #ttl: number;
    readonly #stack = new AsyncDisposableStack();
    readonly #entries = new Map<Key, Entry<Value>>();
    readonly #dispose?: (key: Key, value: Value) => Awaitable<void>;

    public constructor(options: AsyncCacheOptions<Key, Value>) {
        const { resolve, dispose, ttl, sweepInterval } = options;
        this.#resolve = resolve;
        this.#dispose = dispose;
        this.#ttl = ttl;
        this.#stack.use(setInterval(() => this.#sweep(), sweepInterval));
    }

    #sweep(): void {
        const cutoff = performance.now() - this.#ttl;
        for (const [key, entry] of this.#entries) {
            if (entry.timestamp < cutoff) {
                this.#entries.delete(key);
                Promise.try(() => this.#tryDispose(key, entry)).catch(() => { });
            }
        }
    }

    public get(key: Key): Awaitable<Value> {
        if (this.#stack.disposed)
            throw new Error('Cannot access a disposed object.');
        const entry = this.#entries.getOrInsertComputed(key, () => ({ timestamp: 0, hasValue: false }));
        entry.timestamp = performance.now();
        if (entry.hasValue)
            return entry.value!;
        return entry.promise ??= Promise.try(() => this.#resolve(key))
            .then(v => {
                entry.value = v;
                entry.hasValue = true;
                return v;
            })
            .finally(() => entry.promise = undefined);
    }

    public peek(key: Key): Awaitable<Value | undefined> {
        if (this.#stack.disposed)
            throw new Error('Cannot access a disposed object.');
        const entry = this.#entries.get(key);
        if (entry === undefined)
            return undefined;
        if (entry.hasValue)
            return entry.value;
        return entry.promise;
    }

    #tryDispose(key: Key, entry: Entry<Value>): Awaitable<void> {
        const dispose = this.#dispose;
        if (dispose === undefined)
            return;
        if (entry.hasValue)
            return dispose(key, entry.value!);
        else if (entry.promise !== undefined)
            return entry.promise.then(v => dispose(key, v));
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        const dispose = this.#dispose;
        if (dispose !== undefined) {
            for (const [key, entry] of this.#entries)
                this.#stack.defer(() => this.#tryDispose(key, entry));
        }
        this.#entries.clear();
        await this.#stack.disposeAsync();
    }

}
