import './protomod.js';

import { createApp } from '@blargbot/app-host';
import { getDiscordGatewayOrchestrationChannel } from '@blargbot/discord-gateway-common';
import { installRequestHandler } from '@blargbot/discord-rest';
import { createRestManager } from '@discordeno/rest';

import { init } from './init.js';

await using app = createApp();

await using gatewayOrchestrationChannel = getDiscordGatewayOrchestrationChannel(app.amqp);
await using discord = installRequestHandler(createRestManager({
    token: app.config.discord.token,
    applicationId: app.config.discord.applicationId,
    logger: app.logger
}), app.amqp);

await using _service = await init({
    config: app.config,
    logger: app.logger,
    discord,
    orchestration: gatewayOrchestrationChannel
});

await app.ready();

await app.waitForExit();
