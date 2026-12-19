import { sleep } from '@blargbot/util';
import type { AuditLogEvents, DiscordAuditLogChange, DiscordAuditLogEntry } from '@discordeno/types';

export class AuditCache {
    readonly #buckets = new Map<BucketKey, AuditCacheBucket>();
    readonly #controller = new AbortController();

    public async find(options: {
        guildId: bigint;
        type: AuditLogEvents;
        target?: bigint | null;
        changes?: { [P in DiscordAuditLogChange as P['key']]?: (change: P) => boolean };
        filter?: (audit: DiscordAuditLogEntry) => boolean;
    }): Promise<DiscordAuditLogEntry | null> {
        using bucket = this.#getBucket(`${options.type}|${options.guildId}|${options.target === undefined ? 'any' : options.target ?? 'null'}`);
        const changes = { ...options.changes } as { [P in DiscordAuditLogChange['key']]?: (change: DiscordAuditLogChange) => boolean };
        const requiredChangeTypes = new Set(Object.keys(changes) as Array<DiscordAuditLogChange['key']>);
        const filter = options.filter ?? (() => true);
        function testEntry(entry: DiscordAuditLogEntry): boolean {
            if (requiredChangeTypes.size > 0) {
                if (entry.changes === undefined)
                    return false;
                const pendingMatches = new Set(requiredChangeTypes);
                for (const change of entry.changes) {
                    switch (changes[change.key]?.(change)) {
                        case undefined: continue;
                        case false: return false;
                        case true: pendingMatches.delete(change.key);
                            if (pendingMatches.size === 0)
                                break;
                    }
                }
                if (pendingMatches.size > 0)
                    return false;
            }
            return filter(entry);
        }

        for (const entry of [...bucket.entries].reverse()) {
            if (testEntry(entry))
                return entry;
        }

        const pending = Promise.withResolvers<DiscordAuditLogEntry | null>();
        using _expire = setTimeout(() => pending.resolve(null), 2_000);
        const handler = (entry: DiscordAuditLogEntry): void => {
            if (testEntry(entry))
                pending.resolve(entry);
        };
        bucket.pending.add(handler);
        try {
            return await pending.promise;
        } finally {
            bucket.pending.delete(handler);
        }
    }

    public async emit(guildId: bigint, entry: DiscordAuditLogEntry): Promise<void> {
        using stack = new DisposableStack();
        for (const target of [typeof entry.target_id !== 'string' ? 'null' : BigInt(entry.target_id), 'any'] as const) {
            const bucket = stack.use(this.#getBucket(`${entry.action_type}|${guildId}|${target}`));
            bucket.entries.add(entry);
            stack.defer(() => bucket.entries.delete(entry));
            for (const pending of bucket.pending)
                pending(entry);
        }
        await sleep(10_000, this.#controller.signal);
    }

    #getBucket(key: BucketKey): AuditCacheBucket {
        const buckets = this.#buckets;
        return buckets.getOrInsertComputed(key, key => ({
            entries: new Set(),
            pending: new Set(),
            [Symbol.dispose]() {
                if (this.entries.size === 0 && this.pending.size === 0 && buckets.get(key) === this) {
                    buckets.delete(key);
                }
            }
        }));
    }

    public [Symbol.dispose](): void {
        this.#controller.abort(new Error('Audit cache was disposed.'));
    }
}

type BucketKey = `${AuditLogEvents}|${bigint}|${'any' | bigint | 'null'}`;

interface AuditCacheBucket extends Disposable {
    entries: Set<DiscordAuditLogEntry>;
    pending: Set<(entry: DiscordAuditLogEntry) => void>;
}
