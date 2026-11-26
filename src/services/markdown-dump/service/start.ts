import { createApp } from '@blargbot/app-host';
import { Cassandra } from '@blargbot/database';
import { getDumpMarkdownChannel } from '@blargbot/markdown-dump-amqp';

import { Database } from './Database.js';
import { init } from './init.js';

await using app = createApp();

const dumps = getDumpMarkdownChannel(app.amqp);

await using cassandra = new Cassandra(app.config.cassandra, app.logger);
await cassandra.connect();
const database = new Database(cassandra, app.logger);

await using _service = await init({
    database,
    dumps,
    config: app.config
});

await app.waitForExit();
