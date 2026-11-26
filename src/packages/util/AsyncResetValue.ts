import { raceSignal } from './raceSignal.js';
import { whenAborted } from './whenAborted.js';

type State<T> =
    | { success: true; value: T; }
    | { success: false; error(): never; }
export class AsyncResetValue<T> {
    #pending: PromiseWithResolvers<void>;
    #state: State<T> | null = null;
    #registration?: Disposable;

    public get hasValue(): boolean {
        return this.#state?.success === true;
    }

    public constructor() {
        this.#pending = Promise.withResolvers<void>();
    }

    public getValue(signal?: AbortSignal): Promise<T> | T {
        if (this.#state === null)
            return this.#getValueAsync(signal);
        signal?.throwIfAborted();
        if (this.#state.success)
            return this.#state.value;
        return this.#state.error();
    }

    async #getValueAsync(signal?: AbortSignal): Promise<T> {
        while (this.#state === null)
            await raceSignal(this.#pending.promise, signal);
        if (this.#state.success)
            return this.#state.value;
        return this.#state.error();
    }

    #step(): void {
        const previous = this.#pending;
        this.#pending = Promise.withResolvers<void>();
        previous.resolve();
    }

    public resolve(value: T, signal?: AbortSignal): void {
        if (this.#state?.success === false)
            return;

        this.#registration?.[Symbol.dispose]();
        this.#registration = whenAborted(signal, () => this.clear());
        this.#state = { success: true, value };
        this.#step();
    }

    public reject(error: unknown): void {
        this.#registration?.[Symbol.dispose]();
        this.#registration = undefined;
        const fn = typeof error === 'function'
            ? () => { throw (error as () => unknown)(); }
            : () => { throw error; };
        this.#state = { success: false, error: fn };
        this.#step();
    }

    public clear(): void {
        if (this.#state?.success === false)
            return;

        this.#state = null;
    }
}
