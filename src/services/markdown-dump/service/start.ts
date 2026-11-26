import { createApp } from '@blargbot/app-host';
import { getDumpMarkdownChannel } from '@blargbot/markdown-dump-amqp';
import { auth as CassandraAuth, Client as Cassandra } from 'cassandra-driver';

import { Database } from './Database.js';
import { init } from './init.js';

await using app = createApp();

const dumps = getDumpMarkdownChannel(app.amqp);

const cassandra = new Cassandra({
    localDataCenter: 'datacenter1',
    contactPoints: [...app.config.cassandra.contactPoints],
    keyspace: app.config.cassandra.keyspace,
    authProvider: new CassandraAuth.PlainTextAuthProvider(
        app.config.cassandra.username,
        app.config.cassandra.password
    )
});
const database = new Database(cassandra, app.logger);

await using _service = await init({
    database,
    dumps,
    config: app.config
});

await app.waitForExit();
