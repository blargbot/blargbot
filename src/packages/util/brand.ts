export interface Brand<T> {
    test(this: void, target: object): boolean;
    get(this: void, target: object): T | undefined;
    set(this: void, target: object, value: T): void;
    trySet(this: void, target: object, value: T): boolean;
    getOrSet<Obj extends object>(this: void, target: Obj, compute: (target: Obj) => T): T;
}

export function useDynamicBrands(enabled = true): void {
    activeBrand = enabled ? defineDynamicBrand : defineStaticBrand;
}

let activeBrand: undefined | (<T>(name: string) => Brand<T>);

/**
 * Creates a brand which can be applied to other object. There is no visible indication to other callers that a brand has been applied.
 *
 * This is intended to be used as a faster & permanent alternative to WeakMap. Once a value has been branded, it cannot be changed.
 * @param name The name of the brand to create. Only used for debugging purposes.
 * @returns An object which can apply a brand to other objects.
 */
export function defineBrand<T>(name: string): Brand<T> {
    activeBrand ??= (() => {
        try {
            // eslint-disable-next-line @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call, no-new-func
            new Function('return true')();
            return defineDynamicBrand;
        } catch {
            return defineStaticBrand;
        }
    })();
    return activeBrand<T>(name);
}

interface BrandOptions<T, R extends object> {
    readonly name: string;
    hasField(this: void, target: object): target is R;
    setField(this: void, target: object, value: T): asserts target is R;
    getField(this: void, target: R): T;
}

abstract class BrandBase {
    public constructor(target: object) {
        return target;
    }

    public static test<T, R extends object>(this: BrandOptions<T, R>, target: unknown): boolean {
        return isBrandable(target) && this.hasField(target);
    }

    public static set<T, R extends object>(this: BrandOptions<T, R>, target: unknown, value: T): void {
        if (!isBrandable(target))
            throw new TypeError('Only objects can be branded.');
        if (this.hasField(target))
            throw new TypeError(`Value already has the ${this.name} brand.`);
        this.setField(target, value);
    }

    public static trySet<T, R extends object>(this: BrandOptions<T, R>, target: unknown, value: T): boolean {
        if (!isBrandable(target) || this.hasField(target))
            return false;
        this.setField(target, value);
        return true;
    }

    public static get<T, R extends object>(this: BrandOptions<T, R>, target: unknown): T | undefined {
        return isBrandable(target) && this.hasField(target) ? this.getField(target) : undefined;
    }

    public static getOrSet<T, R extends object, Obj>(this: BrandOptions<T, R>, target: Obj, compute: (target: Obj) => T): T {
        if (!isBrandable(target))
            throw new TypeError('Only objects can be branded.');
        if (this.hasField(target))
            return this.getField(target);
        const result = compute(target);
        if (this.hasField(target))
            return this.getField(target);
        this.setField(target, result);
        return result;
    }
}

export function defineDynamicBrand<T>(name: string): Brand<T> {
    assertBrandName(name);

    // eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func
    const makeBrandingIron = new Function('BrandBase', `
return class ${name}Iron extends BrandBase {
    #${name};

    constructor(target, value) {
        super(target);
        this.#${name} = value;
    }

    static hasField(target) {
        return #${name} in target;
    }

    static getField(target) {
        return target.#${name};
    }

    static setField(target, value) {
        new ${name}Iron(target, value);
    }
}
//# sourceURL=brand:${name}`) as (a: typeof BrandBase) => BrandOptions<T, BrandBase>;
    return expose(makeBrandingIron(BrandBase));
}

export function defineStaticBrand<T>(name: string): Brand<T> {
    assertBrandName(name);
    return expose(class BrandingIron extends BrandBase {
        readonly #brand: T;

        public constructor(target: object, value: T) {
            super(target);
            this.#brand = value;
        }

        public static hasField(target: object): target is BrandingIron {
            return #brand in target;
        }

        public static getField(target: BrandingIron): T {
            return target.#brand;
        }

        public static setField(target: object, value: T): asserts target is BrandingIron {
            new BrandingIron(target, value);
        }
    });
}

function isBrandable(value: unknown): value is object {
    return (typeof value === 'object' || typeof value === 'function') && value !== null;
}

function assertBrandName(name: string): void {
    // eslint-disable-next-line no-misleading-character-class
    if (!/^[\p{ID_Start}_$][\p{ID_Continue}\u200C\u200D_$]*$/u.test(name) || name === 'constructor')
        throw new Error('name must be a valid javascript identifier name.');
}

function expose<T, Cls extends BrandOptions<T, BrandBase>>(cls: Cls): Brand<T> {
    return Object.freeze({
        set: BrandBase.set.bind(cls),
        trySet: BrandBase.trySet.bind(cls),
        test: BrandBase.test.bind(cls),
        get: BrandBase.get.bind(cls),
        getOrSet: BrandBase.getOrSet.bind(cls)
    }) as Brand<T>;
}
