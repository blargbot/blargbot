import type { IValueResolverTransform } from '../types.js';

export const divide = makeBinaryMath('divide', (v, d) => v / d);
export const multiply = makeBinaryMath('multiply', (v, d) => v * d);
export const add = makeBinaryMath('add', (v, d) => v + d);
export const sub = makeBinaryMath('sub', (v, d) => v - d);
export const floor = makeUnaryMath('floor', v => Math.floor(v));
export const ceil = makeUnaryMath('ceil', v => Math.ceil(v));

function makeBinaryMath(name: string, impl: (value: number, arg: number) => number): IValueResolverTransform {
    return {
        transform(_compiler, source, ...args) {
            if (args.length !== 1)
                throw new Error(`${name} requires a single numeric argument.`);
            const amount = Number(args[0]);
            if (isNaN(amount))
                throw new Error(`${name} requires a single numeric argument.`);
            return ctx => {
                const value = source(ctx);
                if (typeof value !== 'number')
                    return NaN;
                return impl(value, amount);
            };
        }
    };
}

function makeUnaryMath(name: string, impl: (value: number) => number): IValueResolverTransform {
    return {
        transform(_compiler, source, ...args) {
            if (args.length !== 0)
                throw new Error(`${name} requires a no arguments.`);
            return ctx => {
                const value = source(ctx);
                if (typeof value !== 'number')
                    return NaN;
                return impl(value);
            };
        }
    };
}
