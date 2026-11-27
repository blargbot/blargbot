export interface Brand {
    apply(value: object): boolean;
    test(value: object): boolean;
}

export function defineBrand(name?: string): Brand {
    class BrandingIron extends class {
        public constructor(value: object) {
            return value;
        }
    } {
        readonly #brand = name;
        public static test(value: object): boolean {
            return #brand in value;
        }
    }

    return Object.freeze({
        apply(value: object) {
            if (BrandingIron.test(value))
                return false;

            new BrandingIron(value);
            return true;
        },
        test(value: object) {
            return BrandingIron.test(value);
        }
    });
};
