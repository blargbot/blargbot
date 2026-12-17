export class AuditCache {
    readonly #entries = new Map<string, { value: [bigint | null, string | null]; timestamp: number; }>();
    readonly #pending = new Map<string, PromiseWithResolvers<[bigint | null, string | null]>>();
    readonly #sweepInterval: NodeJS.Timeout;

    public constructor() {
        this.#sweepInterval = setInterval(() => this.#sweep(), 10000).unref();
    }

    #sweep(): void {
        const cutoff = performance.now() - 60000;
        for (const [key, entry] of this.#entries)
            if (entry.timestamp < cutoff)
                this.#entries.delete(key);
    }

    public push(key: string, moderatorId: string | bigint | null | undefined, reason: string | null | undefined): void {
        moderatorId ??= null;
        reason ??= null;
        if (typeof moderatorId === 'string')
            moderatorId = BigInt(moderatorId);

        const pending = this.#pending.get(key);
        if (pending !== undefined) {
            pending.resolve([moderatorId, reason]);
            this.#pending.delete(key);
        }

        this.#entries.set(key, { value: [moderatorId, reason], timestamp: performance.now() });
    }

    public async get(key: string): Promise<[moderatorId: bigint | null, reason: string | null]> {
        const current = this.#entries.get(key);
        if (current !== undefined)
            return current.value;

        return await this.#pending.getOrInsertComputed(key, () => {
            const pending = Promise.withResolvers<[bigint | null, string | null]>();
            pending.promise.catch(() => { });
            const timeout = setTimeout(() => pending.resolve([null, null]), 1000);
            void pending.promise.finally(() => timeout[Symbol.dispose]());
            return pending;
        }).promise;
    }

    public [Symbol.dispose](): void {
        this.#sweepInterval[Symbol.dispose]();
    }
}
