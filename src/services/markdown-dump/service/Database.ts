import type { Logger } from '@blargbot/app-host';
import type { DumpEntry } from '@blargbot/markdown-dump-amqp';
import type { Client as Cassandra } from 'cassandra-driver';

export class Database {
    readonly #db: Cassandra;
    readonly #logger: Logger;
    public constructor(
        db: Cassandra,
        logger: Logger
    ) {
        this.#db = db;
        this.#logger = logger;
    }

    public async add(dump: DumpEntry): Promise<void> {
        const ttl = dump.expiry.total({ unit: 'milliseconds', relativeTo: Temporal.Now.zonedDateTimeISO() });
        await this.#db.execute(
            `INSERT INTO message_outputs (id, content, embeds, channelid)\nVALUES (:id, :content, :embeds, :channelid)\nUSING TTL ${ttl}`,
            {
                id: dump.id,
                channelid: dump.channelId,
                content: dump.content,
                embeds: dump.embeds === undefined ? undefined : JSON.stringify(dump.embeds)
            },
            { prepare: true });
    }

    public async get(id: string): Promise<DumpEntry | undefined> {
        const dump = await this.#db.execute('SELECT id, content, embeds, channelid, TTL(channelid) as expiry FROM message_outputs WHERE id = :id', { id }, { prepare: true });
        if (dump.rows.length === 0)
            return undefined;

        const row = dump.rows[0];
        return {
            id: BigInt((row.get('id') as Long.Long).toString()),
            channelId: BigInt((row.get('channelid') as Long.Long).toString()),
            expiry: Temporal.Duration.from({ milliseconds: row.get('expiry') as number }),
            content: row.get('content') as string | undefined,
            embeds: reviveEmbeds(row.get('embeds') as unknown)
        };
    }

    public async migrate(): Promise<void> {
        try {
            await this.#db.execute(
                'CREATE TABLE IF NOT EXISTS message_outputs (\n' +
                '    id BIGINT PRIMARY KEY,\n' +
                '    content TEXT,\n' +
                '    embeds TEXT,\n' +
                '    channelid BIGINT,\n' +
                ')');
        } catch (err: unknown) {
            this.#logger.error(err);
        }
    }
}

function reviveEmbeds(value: unknown): DumpEntry['embeds'] {
    if (typeof value !== 'string')
        return undefined;

    return JSON.parse(value, (key, value: unknown) => {
        if (key === 'timestamp' && typeof value === 'string')
            return Temporal.Instant.from(value);
        return value;
    }) as DumpEntry['embeds'];
}
