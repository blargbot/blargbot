export class Lazy<T> {
    #value?: T;
    #hasValue = false;
    readonly #factory: () => T;

    public get hasValue(): boolean {
        return this.#hasValue;
    }

    public get value(): T {
        if (this.#hasValue)
            return this.#value!;
        this.#value = this.#factory();
        this.#hasValue = true;
        return this.#value;
    }

    public get peek(): T | undefined {
        return this.#value;
    }

    public constructor(factory: () => T) {
        this.#factory = factory;
    }

    public clear(): void {
        this.#hasValue = false;
        this.#value = undefined;
    }
}

export class LazyAsync<T> {
    #promise?: Promise<T>;
    readonly #factory: () => Awaitable<T>;

    public get value(): Promise<T> {
        if (this.#promise === undefined) {
            const promise = Promise.try(this.#factory);
            this.#promise = promise;
            promise.catch(() => {
                if (this.#promise === promise)
                    this.#promise = undefined;
            });
        }
        return this.#promise;
    }

    public get peek(): Promise<T> | undefined {
        return this.#promise;
    }

    public constructor(factory: () => Awaitable<T>) {
        this.#factory = factory;
    }

    public clear(): void {
        this.#promise = undefined;
    }
}
