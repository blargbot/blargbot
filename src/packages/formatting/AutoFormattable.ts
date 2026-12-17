import type { IFormattable, IFormatter } from './types.js';
import { format } from './types.js';

export class AutoFormattable<T> implements IFormattable<Formatted<T>> {
    readonly #source: T;
    public constructor(source: T) {
        this.#source = source;
    }

    public [format](formatter: IFormatter): Formatted<T> {
        return AutoFormattable.#format(this.#source, formatter) as Formatted<T>;
    }

    public format(formatter: IFormatter): Formatted<T> {
        return this[format](formatter);
    }

    static #format(value: unknown, formatter: IFormatter): unknown {
        switch (typeof value) {
            case 'bigint':
            case 'string':
            case 'boolean':
            case 'number':
            case 'symbol':
            case 'function':
            case 'undefined':
                return value;
            case 'object': {
                if (value === null)
                    return value;
                if (format in value)
                    return AutoFormattable.#format((value as IFormattable<unknown>)[format](formatter), formatter);
                if (!Array.isArray(value) && Reflect.getPrototypeOf(value) !== Object.prototype)
                    return value;
                const result = structuredClone(value);
                for (const key of Reflect.ownKeys(result)) {
                    const descriptor = Reflect.getOwnPropertyDescriptor(result, key)!;
                    if (descriptor.get === undefined && descriptor.set === undefined && descriptor.configurable !== false) {
                        descriptor.value = AutoFormattable.#format(descriptor.value, formatter);
                        Reflect.defineProperty(result, key, descriptor);
                    }
                }
                return result;
            }
        }
    }
}

type Formatted<T> = T extends IFormattable<infer R> ? Formatted<R> :
    // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
    T extends Function ? T :
    T extends object ? { [P in keyof T]: Formatted<T[P]> } :
    T;
