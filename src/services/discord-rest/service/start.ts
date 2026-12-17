import { createApp } from '@blargbot/app-host';
import { getDiscordRestChannel } from '@blargbot/discord-rest-common';
import { createRestManager } from '@discordeno/rest';

import { init } from './init.js';

await using app = createApp();

const discord = createRestManager({
    token: app.config.discord.token,
    applicationId: app.config.discord.applicationId,
    logger: app.logger
});

await using rest = getDiscordRestChannel(app.amqp);

await using _service = await init({
    rest,
    discord,
    logger: app.logger,
    config: app.config
});

await app.ready();

await app.waitForExit();
