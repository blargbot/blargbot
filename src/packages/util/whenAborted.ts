import { disposable } from './disposable.js';

export function whenAborted(signal: AbortSignal | undefined, handler: (reason: unknown) => void): Disposable {
    if (signal === undefined)
        return disposable.empty;

    if (signal.aborted) {
        const timeout = setImmediate(handler, signal.reason);
        return disposable.callback(clearImmediate, timeout);
    }

    const callback = (): void => handler(signal.reason);
    signal.addEventListener('abort', callback, { once: true });
    return disposable.callback(() => signal.removeEventListener('abort', callback));
}
