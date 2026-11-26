import { createApp } from '@blargbot/app-host';
import { getDiscordGatewayChannel } from '@blargbot/discord-gateway-amqp';

import { init } from './init.js';

await using app = createApp();

const gateway = getDiscordGatewayChannel(app.amqp);

await using _handle = await init({
    gateway
});

await app.waitForExit();
