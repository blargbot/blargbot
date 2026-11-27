import { Callable } from './Callable.js';

export interface Debounced<Args extends readonly unknown[]> {
    (...args: Args): void;
    get isQueued(): boolean;
    cancel(): void;
    unref(): void;
    ref(): void;
}

export function debounce<const Args extends readonly unknown[] = []>(callback: (...args: Args) => void, timeoutMs: number, maxTimeoutMs: number = Infinity): Debounced<Args> {
    return new Debounced(callback, timeoutMs, maxTimeoutMs);
}

// eslint-disable-next-line @typescript-eslint/naming-convention
const Debounced = class <Args extends readonly unknown[]> extends Callable<(...args: Args) => void> implements Debounced<Args> {
    readonly #callback: (...args: Args) => void;
    readonly #timeoutMs: number;
    readonly #maxTimeoutMs: number;
    #ref = true;
    #pending?: NodeJS.Timeout;
    #debounceStartTime?: number;

    public get isQueued(): boolean {
        return this.#pending !== undefined;
    }

    public constructor(callback: (...args: Args) => void, timeoutMs: number, maxTimeoutMs: number = Infinity) {
        super((...args: Args) => this.#execute(args));
        this.#callback = callback;
        this.#timeoutMs = timeoutMs;
        this.#maxTimeoutMs = maxTimeoutMs;
    }

    public cancel(): void {
        clearTimeout(this.#pending);
        this.#pending = undefined;
        this.#debounceStartTime = undefined;
    }

    public ref(): void {
        if (this.#ref)
            return;
        this.#ref = true;
        this.#pending?.ref();
    }

    public unref(): void {
        if (!this.#ref)
            return;
        this.#ref = false;
        this.#pending?.unref();
    }

    #execute(args: Args): void {
        const now = performance.now();
        this.#debounceStartTime ??= now;
        const runAt = Math.min(now + this.#timeoutMs, this.#debounceStartTime + this.#maxTimeoutMs);
        clearTimeout(this.#pending);
        this.#pending = setTimeout(() => {
            this.#pending = undefined;
            this.#debounceStartTime = undefined;
            this.#callback(...args);
        }, Math.max(0, runAt - now));
        if (!this.#ref)
            this.#pending.unref();
    }
};
