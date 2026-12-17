import { whenAborted } from './whenAborted.js';

export async function sleep(delay: number, signal?: AbortSignal): Promise<void> {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    using _timeout = setTimeout(resolve, delay);
    using _aborted = whenAborted(signal, reject);
    await promise;
}
