import { createApp } from '@blargbot/app-host';
import { Cassandra, RethinkDb, RethinkDbGuildStore } from '@blargbot/database';
import { DiscordChangeEventClient } from '@blargbot/discord-change-detector';
import { installRequestHandler } from '@blargbot/discord-rest';
import { GuildSettingsClient } from '@blargbot/settings';
import { createRestManager } from '@discordeno/rest';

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

await using discord = installRequestHandler(createRestManager({
    token: app.config.discord.token,
    applicationId: app.config.discord.applicationId,
    logger: app.logger
}), app.amqp);
await using changes = new DiscordChangeEventClient(app.amqp);
await using settings = new GuildSettingsClient(guilds, app.amqp);

await using _service = await init({
    changes,
    discord,
    settings,
    partitionCount,
    partitionId
});

await app.waitForExit();
