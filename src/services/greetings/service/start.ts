import { createApp } from '@blargbot/app-host';
import { BBTagClient } from '@blargbot/bbtag-runner';
import { RethinkDb, RethinkDbGuildStore } from '@blargbot/database';
import { DiscordGatewayClient } from '@blargbot/discord-gateway';
import { installRequestHandler } from '@blargbot/discord-rest';
import { createRestManager } from '@discordeno/rest';

import { init } from './init.js';

await using app = createApp();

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

await using _service = await init({
    bbtag,
    database,
    discord,
    gateway
});

await app.waitForExit();
