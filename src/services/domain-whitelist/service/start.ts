import { createApp } from '@blargbot/app-host';
import { RethinkDb, RethinkDbBotVariableStore } from '@blargbot/database';
import { getDomainWhitelistChannel } from '@blargbot/domain-whitelist-amqp';

import { init } from './init.js';

await using app = createApp();

await using whitelist = getDomainWhitelistChannel(app.amqp);

await using rethinkdb = new RethinkDb(app.config.rethink, app.logger);
await rethinkdb.connect();
const database = new RethinkDbBotVariableStore(rethinkdb, app.logger);

await using _service = await init({
    database,
    whitelist
});

await app.waitForExit();
