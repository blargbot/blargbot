declare class Wolken {
    public constructor(key: string, keyType?: string, userAgent?: string);

    public getTags(hidden?: boolean): Promise<string[]>;
    public getTypes(hidden?: boolean): Promise<string[]>;
    public getInfo(): Promise<unknown>;
    public getRandom(options: WolkeTypeQueryOptions): Promise<Wolken.WolkeResult>;
    public getRandom(options: WolkeTagQueryOptions): Promise<Wolken.WolkeResult>;
}

declare namespace Wolken {
    interface WolkeResult {
        url: string;
    }

    interface WolkeQueryOptionsBase {
        type?: string;
        tags?: string[];
        allowNSFW?: boolean | string;
        hidden?: boolean;
        filetype?: string;
    }

    interface WolkeTypeQueryOptions extends WolkeQueryOptionsBase {
        type: string;
    }

    interface WolkeTagQueryOptions extends WolkeQueryOptionsBase {
        tags: string[];
    }
}
export = Wolken