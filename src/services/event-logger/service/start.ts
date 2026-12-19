import { createApp } from '@blargbot/app-host';
import { Cassandra, CassandraDbChatLogStore, PostgresDb, RethinkDb, RethinkDbGuildStore } from '@blargbot/database';
import { DiscordGatewayClient } from '@blargbot/discord-gateway';
import { installRequestHandler } from '@blargbot/discord-rest';
import { GuildSettingsClient } from '@blargbot/settings';
import { Translator } from '@blargbot/translations';
import { createRestManager } from '@discordeno/rest';

import { DiscordCacheRepository } from './db/DiscordCacheRepository.js';
import { init } from './init.js';

const partitionCount = Number(process.env['APP_PARTITION_COUNT'] ?? '1');
const partitionId = Number(process.env['APP_PARTITION_ID'] ?? '0');
await using app = createApp({ workerId: `${partitionId}/${partitionCount}` });

await using postgres = new PostgresDb(app.config.postgres, app.logger);
await using rethink = new RethinkDb(app.config.rethink, app.logger);
await using cassandra = new Cassandra(app.config.cassandra, app.logger);

const database = new DiscordCacheRepository(postgres);
const chatlog = new CassandraDbChatLogStore(cassandra, app.logger);

await Promise.all([
    rethink.connect(),
    cassandra.connect().then(() => chatlog.migrate()),
    postgres.connect()
]);

using guilds = new RethinkDbGuildStore(rethink, app.logger);

await using gateway = new DiscordGatewayClient(app.amqp);
await using discord = installRequestHandler(createRestManager({
    token: app.config.discord.token,
    applicationId: app.config.discord.applicationId,
    logger: app.logger
}), app.amqp);
await using settings = new GuildSettingsClient(guilds, app.amqp);

await using translator = new Translator({
    fetch,
    logger: app.logger,
    amqp: app.amqp
});

await using _service = await init({
    amqp: app.amqp,
    discord,
    settings,
    gateway,
    database,
    chatlog: {
        async findMessage(messageId) {
            return await chatlog.getByMessageId(messageId.toString()) ?? null;
        }
    },
    translator,
    partitionCount,
    partitionId
});

await app.ready();

await app.waitForExit();
