import { createApp } from '@blargbot/app-host';
import { Cassandra, CassandraDbChatLogStore, RethinkDb, RethinkDbGuildStore } from '@blargbot/database';
import { DiscordGatewayClient } from '@blargbot/discord-gateway';

import { GuildSettingsClient } from '../../../packages/settings/GuildSettingsClient.js';
import { init } from './init.js';

const partitionCount = Number(process.env['APP_PARTITION_COUNT'] ?? '1');
const partitionId = Number(process.env['APP_PARTITION_ID'] ?? '0');
await using app = createApp({ workerId: `${partitionId}/${partitionCount}` });

await using rethink = new RethinkDb(app.config.rethink, app.logger);
await using cassandra = new Cassandra(app.config.cassandra, app.logger);

await Promise.all([
    rethink.connect(),
    cassandra.connect()
]);

using guilds = new RethinkDbGuildStore(rethink, app.logger);
const chatlogs = new CassandraDbChatLogStore(cassandra, app.logger);
await chatlogs.migrate();

await using gateway = new DiscordGatewayClient(app.amqp);
await using settings = new GuildSettingsClient(guilds, app.amqp);

await using _service = await init({
    chatlogs,
    gateway,
    settings,
    partitionCount,
    partitionId
});

await app.waitForExit();
