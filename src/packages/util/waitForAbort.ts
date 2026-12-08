import { whenAborted } from './whenAborted.js';

export async function waitForAbort(signal: AbortSignal | undefined, cancel?: AbortSignal): Promise<unknown> {
    const { promise, resolve, reject } = Promise.withResolvers<unknown>();
    using _abort = whenAborted(signal, resolve);
    using _cancel = whenAborted(cancel, reject);
    return await promise;
}

export async function waitWithAbort<T>(source: Awaitable<T>, signal: AbortSignal | undefined): Promise<T> {
    const result = Promise.withResolvers<T>();

    Promise.resolve(source).then(result.resolve, result.reject);
    using _aborted = whenAborted(signal, result.reject);

    return await result.promise;
}

export async function* iterateWithAbort<Yield, Return, Next>(source: Awaitable<Iterable<Yield, Return, Next> | AsyncIterable<Yield, Return, Next>>, signal: AbortSignal | undefined): AsyncGenerator<Yield, Return, Next> {
    const s = await source;
    const iterator = Symbol.asyncIterator in s
        ? s[Symbol.asyncIterator]()
        : s[Symbol.iterator]();
    try {
        const next = await waitWithAbort(iterator.next(), signal);
        if (next.done === true)
            return next.value;

        let input = yield next.value;
        while (true) {
            const next = await waitWithAbort(iterator.next(input), signal);
            if (next.done === true)
                return next.value;
            input = yield next.value;
        }
    } finally {
        try {
            void Promise.resolve(iterator.return?.()).catch(() => { });
        } catch {
            // NO-OP
        }
    }
}

export function combineSignals(...signals: Array<AbortSignal | undefined>): Disposable & { signal: AbortSignal; } {
    const stack = new DisposableStack();
    const controller = new AbortController();
    const abort = controller.abort.bind(controller);
    for (const signal of signals)
        stack.use(whenAborted(signal, abort));
    stack.use(whenAborted(controller.signal, () => stack.dispose()));
    return {
        [Symbol.dispose]: () => stack.dispose(),
        signal: controller.signal
    };
}
