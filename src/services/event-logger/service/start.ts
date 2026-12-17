import { createApp } from '@blargbot/app-host';
import { CrowdinTranslationSource } from '@blargbot/crowdin';
import { Cassandra, CassandraDbChatLogStore, PostgresDb, RethinkDb, RethinkDbGuildStore } from '@blargbot/database';
import { DiscordGatewayClient } from '@blargbot/discord-gateway';
import { installRequestHandler } from '@blargbot/discord-rest';
import { CacheMiddleware, FormatStringCompiler, Formatter, transformers, TranslationMiddleware } from '@blargbot/formatting';
import { GuildSettingsClient } from '@blargbot/settings';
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

using crowdinSource = new CrowdinTranslationSource('a713aad8fe135bf923f9587yoka', fetch);
const translator = new TranslationMiddleware(
    crowdinSource,
    (...args) => app.logger.error(...args)
);
const formatCompiler = new FormatStringCompiler({
    middleware: [new CacheMiddleware()],
    transformers: {
        ...transformers
    }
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
    formaterSource: locale => new Formatter(
        new Intl.Locale(locale),
        [translator],
        formatCompiler
    ),
    partitionCount,
    partitionId
});

await app.ready();

await app.waitForExit();
