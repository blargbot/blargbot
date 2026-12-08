import { defineBrand } from './brand.js';

export type CallableConstructor = abstract new <Fn extends Callable> (instance: Fn) => Fn;
export type Callable =
    | ((this: never, ...args: never) => unknown)
    | (abstract new (...args: never) => unknown);

const brand = defineBrand<void>('callable');

// eslint-disable-next-line @typescript-eslint/naming-convention
export const Callable = class <T extends Callable> {
    public constructor(instance: T) {
        if (typeof instance !== 'function')
            throw new TypeError('Only functions may be callable');
        if (!brand.trySet(instance))
            throw new TypeError('The instance passed to the super(...) must not be reused. It should be defined inline and be a per-instance value.');

        definePrototypeChain(new.target, Reflect.getPrototypeOf(instance));

        Reflect.setPrototypeOf(instance, new.target.prototype);
        return instance;
    }
} as CallableConstructor;
Reflect.setPrototypeOf(Callable.prototype as object, Function.prototype);
Reflect.setPrototypeOf(Callable, Function);
Object.freeze(Callable.prototype);
Object.freeze(Callable);

const expectedPrototypes = new WeakMap<Callable, [first: Callable, expected: object | null]>();
function definePrototypeChain(target: Callable, prototype: object | null): void {
    const subtype = findDirectInheritorOf(target);
    const [first, expected] = expectedPrototypes.getOrInsertComputed(subtype, t => {
        const proto = t.prototype as object | null;
        if (proto !== null && Reflect.getPrototypeOf(proto) === Callable.prototype) {
            if (!Reflect.setPrototypeOf(proto, prototype))
                throw new TypeError(`Failed to adjust the prototype of ${subtype.name} to inherit from ${s(prototype)}`);
        }
        return [target, prototype];
    });
    if (expected !== prototype)
        throw new TypeError(`Types deriving from Callable must always use the same type of function. ${first.name} initially supplied a ${s(expected)} via ${subtype.name} but ${target.name} has now supplied a ${s(prototype)}`);
}

function s(value: object | null): string {
    try {
        // String(Reflect.getPrototypeOf(() => {})) throws due to Function.prototype.toString expecting `this` to be a Function, but Function.prototype is not a function.
        // Instead, use the constructor name.
        if (value !== null) {
            const ctor = value.constructor;
            if (typeof ctor === 'function' && ctor.prototype === value) {
                const name = ctor.name;
                if (typeof name === 'string') {
                    return name.length > 0
                        ? name
                        : '<anonymous class>';
                }
            }
        }
        // eslint-disable-next-line @typescript-eslint/no-base-to-string
        return String(value);
    } catch {
        return '<unknown>';
    }
}

const directSubclasses = new WeakMap<Callable, Callable | null>();
function findDirectInheritorOf(target: Callable): Callable {
    if (target === Callable) {
        throw new TypeError(
            'Callable is an abstract class and should not be constructed directly. Create a derived class which passes in an inline function to super(...)\n' +
            'e.g.\n' +
            'class MyClass extends Callable {\n' +
            '  constructor(arg1, arg2) {\n' +
            '    super((a,b,c) => this.#doSomething(arg1, arg2, a, b, c));\n' +
            '  }\n' +
            '  #doSomething(v1, v2, a, b, c) {\n' +
            '    // ...\n' +
            '  }\n' +
            '}\n' +
            'const myInstance = new MyClass(1,2);\n' +
            'myInstance(\'a\', \'b\', \'c\');'
        );
    }
    const result = directSubclasses.getOrInsertComputed(target, t => {
        const baseType = Reflect.getPrototypeOf(t);
        if (baseType === Callable)
            return t;

        if (typeof baseType !== 'function')
            return null;

        return findDirectInheritorOf(baseType as Callable);
    });
    if (result === null)
        throw new Error('Cannot locate what type in the inheritance chain extends Callable. Ensure you do not call Reflect.setPrototypeOf(MyClass, somethingElse) on the class which extends Callable.');
    return result;
}
