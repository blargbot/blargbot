import './protomod.js';

import { createApp } from '@blargbot/app-host';
import { getDiscordGatewayChannel, getDiscordGatewayOrchestrationChannel } from '@blargbot/discord-gateway-common';

import { init } from './init.js';
import { ShardManager } from './ShardManager.js';

await using app = createApp();

await using shards = new ShardManager(app.instanceId, app.logger);

await using gateway = getDiscordGatewayChannel(app.amqp);
await using orchestration = getDiscordGatewayOrchestrationChannel(app.amqp);

await using _service = init({
    shards,
    gateway,
    orchestration,
    logger: app.logger,
    workerId: app.instanceId
});

await app.ready();

await app.waitForExit();
