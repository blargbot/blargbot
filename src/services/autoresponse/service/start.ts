import { createApp } from '@blargbot/app-host';
import { BBTagClient } from '@blargbot/bbtag-runner';
import { RethinkDb, RethinkDbGuildStore } from '@blargbot/database';
import { DiscordGatewayClient } from '@blargbot/discord-gateway';
import { installRequestHandler } from '@blargbot/discord-rest';
import { PooledAsyncRegexRunner } from '@blargbot/util';
import { createRestManager } from '@discordeno/rest';

import { init } from './init.js';

const partitionCount = Number(process.env['APP_PARTITION_COUNT'] ?? '1');
const partitionId = Number(process.env['APP_PARTITION_ID'] ?? '0');
await using app = createApp({ workerId: `${partitionId}/${partitionCount - 1}` });

const bbtag = new BBTagClient(app.amqp);
const gateway = new DiscordGatewayClient(app.amqp);
const discord = installRequestHandler(createRestManager({
    token: app.config.discord.token,
    applicationId: app.config.discord.applicationId,
    logger: app.logger
}), app.amqp);

await using rethinkdb = new RethinkDb(app.config.rethink, app.logger);
await rethinkdb.connect();
using database = new RethinkDbGuildStore(rethinkdb, app.logger);
using asyncRegex = new PooledAsyncRegexRunner();

await using _service = await init({
    bbtag,
    database,
    discord,
    gateway,
    partitionId,
    partitionCount,
    asyncRegex
});

await app.waitForExit();
