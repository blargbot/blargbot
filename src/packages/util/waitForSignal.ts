import { whenAborted } from './whenAborted.js';

type OneOrMore<T> = readonly [T, ...T[]];
type ConcatOptional<Items extends readonly unknown[], Trailing extends readonly unknown[]> = [...Items] | [...Items, ...Trailing];
export async function waitForSignal<const T extends OneOrMore<NodeJS.Signals>>(...signals: ConcatOptional<T, [signal?: AbortSignal]>): Promise<T[number]> {
    const { resolve, reject, promise } = Promise.withResolvers<T[number]>();
    const [signalNames, abort] = splitArgs<T>(signals);
    if (signalNames.length === 0)
        throw new Error('No signals supplied.');
    const mapping = signalNames.map(s => [s, () => resolve(s)] as const);
    for (const [signal, handle] of mapping)
        process.once(signal, handle);
    try {
        using _ = whenAborted(abort, reject);
        return await promise;
    } finally {
        for (const [signal, handle] of mapping)
            process.off(signal, handle);
    }
}

function splitArgs<T extends OneOrMore<unknown>>(signals: ConcatOptional<T, [signal?: AbortSignal]>): [[...T], AbortSignal | undefined] {
    const last = signals.at(-1);
    if (last instanceof AbortSignal || last === undefined)
        return [signals.slice(0, -1) as [...T], last as AbortSignal | undefined];
    return [signals as [...T], undefined];
}
