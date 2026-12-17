import { memoize } from './memoize.js';

export const disposable = {
    empty: {
        [Symbol.dispose]() { },
        [Symbol.asyncDispose]() { return Promise.resolve(); }
    } as Disposable & AsyncDisposable,
    callback,
    lazy,
    hide,
    guard(this: void, stack: { readonly disposed: boolean; } | boolean, name: string) {
        switch (stack) {
            case false:
                return;
            case true:
                break;
            default:
                if (stack.disposed)
                    return;
                break;
        }
        const error = Error(`Cannot access disposed object ${name}.`);
        Error.captureStackTrace(error, disposable.guard);
        throw error;
    },
    deferred(this: void): Disposable & { use(target: Disposable): void; } {
        let current: Disposable | undefined;
        let disposed = true;
        return {
            [Symbol.dispose]: memoize(() => {
                disposed = true;
                current?.[Symbol.dispose]();
            }),
            use(target) {
                if (current !== undefined)
                    throw new Error('disposable.deferred can only be supplied a target once.');
                current = target;
                if (disposed)
                    target[Symbol.dispose]();
            }
        };
    },
    tracker(): DisposableTracker {
        const active = new Set<{ value: Disposable; }>();
        return Object.assign(
            function track<T extends Disposable>(value: T): T {
                const ref = { value };
                const def = Reflect.getOwnPropertyDescriptor(value, Symbol.dispose)
                    ?? { value: value[Symbol.dispose], configurable: true, writable: true, enumerable: false };
                if (typeof def.value !== 'function')
                    throw new Error('Value is not disposable.');

                const dispose = def.value.bind(value);
                active.add(ref);
                if (!Reflect.defineProperty(value, Symbol.dispose, {
                    ...def,
                    value: () => {
                        active.delete(ref);
                        dispose();
                    }
                })) {
                    throw new Error('Cannot track the disposal of this object; wrapping the dispose method failed.');
                }
                return value;
            },
            {
                [Symbol.dispose]() {
                    using stack = new DisposableStack();
                    for (const { value } of active)
                        stack.use(value);
                }
            }
        );
    },
    asyncTracker(): AsyncDisposableTracker {
        const active = new Set<{ value: Disposable | AsyncDisposable; }>();
        return Object.assign(
            function track<T extends Disposable | AsyncDisposable>(value: T): T {
                const ref = { value };
                const key = (Symbol.asyncDispose in value ? Symbol.asyncDispose : Symbol.dispose) as keyof T;
                const def = Reflect.getOwnPropertyDescriptor(value, key)
                    ?? { value: value[key], configurable: true, writable: true, enumerable: false };
                if (typeof def.value !== 'function')
                    throw new Error('Value is not disposable.');

                const dispose = def.value.bind(value) as () => Awaitable<void>;
                active.add(ref);
                if (!Reflect.defineProperty(value, key, {
                    ...def,
                    value: () => {
                        active.delete(ref);
                        return dispose();
                    }
                })) {
                    throw new Error('Cannot track the disposal of this object; wrapping the dispose method failed.');
                };
                return value;
            },
            {
                async [Symbol.asyncDispose]() {
                    await using stack = new AsyncDisposableStack();
                    for (const { value } of active)
                        stack.use(value);
                }
            }
        );
    }
};

export interface DisposableTracker extends Disposable {
    <T extends Disposable>(value: T): T;
}

export interface AsyncDisposableTracker extends AsyncDisposable {
    <T extends Disposable | AsyncDisposable>(value: T): T;
}

function callback<const Args extends readonly unknown[]>(fn: (...args: Args) => void, ...args: Args): Disposable {
    return {
        [Symbol.dispose]: memoize(() => fn(...args))
    };
}

function hide(value: Disposable): Disposable;
function hide(value: AsyncDisposable): AsyncDisposable;
function hide(value: Disposable | AsyncDisposable): Disposable | AsyncDisposable;
function hide(value: Disposable | AsyncDisposable): Disposable | AsyncDisposable {
    if (Symbol.asyncDispose in value)
        return { [Symbol.asyncDispose]: value[Symbol.asyncDispose].bind(value) };
    if (Symbol.dispose in value)
        return { [Symbol.dispose]: value[Symbol.dispose].bind(value) };
    throw new Error('Value is not disposable.');
}

function lazy(fn: () => Disposable | undefined): Disposable;
function lazy(fn: () => Awaitable<AsyncDisposable | Disposable | undefined>): Disposable & AsyncDisposable;
function lazy(fn: () => unknown): Disposable & AsyncDisposable {
    fn = memoize(fn);
    return {
        [Symbol.dispose]() {
            const result = fn();
            if (result instanceof Promise)
                throw new Error('Cannot dispose an async lazy value.');
            if (typeof result !== 'object' && typeof result !== 'function' || result === null)
                return;

            if (Symbol.dispose in result) {
                const dispose = result[Symbol.dispose];
                if (typeof dispose === 'function')
                    dispose.call(result);
            }
        },
        async [Symbol.asyncDispose]() {
            const result = await fn();
            if (typeof result !== 'object' && typeof result !== 'function' || result === null)
                return;

            if (Symbol.asyncDispose in result) {
                const dispose = result[Symbol.asyncDispose];
                if (typeof dispose === 'function')
                    await dispose.call(result);
            }

            if (Symbol.dispose in result) {
                const dispose = result[Symbol.dispose];
                if (typeof dispose === 'function')
                    dispose.call(result);
            }
        }
    };
}
