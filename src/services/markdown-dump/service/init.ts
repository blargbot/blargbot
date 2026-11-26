import type { Configuration } from '@blargbot/app-host';
import type { DumpMarkdownChannel } from '@blargbot/markdown-dump-amqp';
import { snowflake } from '@blargbot/util';

import type { Database } from './Database.js';

export interface Options {
    readonly database: Database;
    readonly dumps: DumpMarkdownChannel;
    readonly config: Configuration;
}

const epoch = Temporal.Instant.from('2015-01-01T00:00:00Z');
const defaultDuration = Temporal.Duration.from({ days: 7 });
export async function init(options: Options): Promise<AsyncDisposable> {
    const { database, dumps, config } = options;

    await database.migrate();

    const consumer = await dumps.handleCreate(async message => {
        const id = snowflake.create(epoch);
        await database.add({
            id,
            channelId: message.channelId,
            expiry: message.duration ?? defaultDuration,
            content: message.content,
            embeds: message.embeds
        });
        return {
            id,
            url: config.website.url(`dumps/${id}`)
        };
    });

    return {
        async [Symbol.asyncDispose]() {
            await using _0 = consumer;
        }
    };
}
