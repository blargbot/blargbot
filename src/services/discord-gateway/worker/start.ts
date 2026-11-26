import './protomod.js';

import { createApp } from '@blargbot/app-host';
import { getDiscordGatewayChannel, getDiscordGatewayOrchestrationChannel } from '@blargbot/discord-gateway-amqp';

import { init } from './init.js';
import { ShardManager } from './ShardManager.js';

await using app = createApp();

await using shards = new ShardManager(app.instanceId, app.logger);

const gateway = getDiscordGatewayChannel(app.amqp);
await using orchestration = getDiscordGatewayOrchestrationChannel(app.amqp, app.instanceId);

await using _service = await init({
    shards,
    gateway,
    orchestration,
    logger: app.logger
});

await app.waitForExit();
