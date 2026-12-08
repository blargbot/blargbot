import type { Dump, DumpStore, Snowflake } from '@blargbot/domain';
import type { Logger } from '@blargbot/logger';
import type { types } from 'cassandra-driver';

import type { Cassandra } from '../clients/index.js';

export class CassandraDbDumpStore implements DumpStore {
    public constructor(
        protected readonly cassandra: Cassandra,
        protected readonly logger: Logger
    ) {
    }

    public async add(dump: Dump): Promise<void> {
        await this.cassandra.execute(
            `INSERT INTO message_outputs (id, content, embeds, channelid)\nVALUES (:id, :content, :embeds, :channelid)\nUSING TTL ${dump.expiry}`,
            {
                id: dump.id,
                channelid: dump.channelid,
                content: dump.content,
                embeds: dump.embeds === undefined ? undefined : JSON.stringify(dump.embeds)
            },
            { prepare: true });
    }

    public async get(id: string): Promise<Dump | undefined> {
        const dump = await this.cassandra.execute('SELECT id, content, embeds, channelid, TTL(channelid) as expiry FROM message_outputs WHERE id = :id', { id }, { prepare: true });
        const record = dump.rows.at(0);
        if (record === undefined)
            return undefined;

        return {
            id: (record.id as types.Long).toString() as Snowflake,
            channelid: (record.channelid as types.Long).toString() as Snowflake,
            content: (record.content as string | null) ?? undefined,
            embeds: (JSON.parse(record.embeds as string) as object[] | null) ?? undefined,
            expiry: (record.expiry as number)
        };
    }

    public async migrate(): Promise<void> {
        try {
            await this.cassandra.execute(
                'CREATE TABLE IF NOT EXISTS message_outputs (\n    id BIGINT PRIMARY KEY,\n    content TEXT,\n    embeds TEXT,\n    channelid BIGINT,\n)');
        } catch (err: unknown) {
            this.logger.error(err);
        }
    }
}
