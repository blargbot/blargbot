import { env } from 'node:process';

import { createApp } from '@blargbot/app-host';
import { DiscordGatewayClient } from '@blargbot/discord-gateway';
import { getDiscordInteractionStreamChannel } from '@blargbot/discord-interaction-stream-amqp';

import { init } from './init.js';

const partitionCount = Number(env['APP_PARTITION_COUNT'] ?? '1');
const partitionId = Number(env['APP_PARTITION_ID'] ?? '0');
await using app = createApp({ workerId: `${partitionId}/${partitionCount - 1}` });

const gateway = new DiscordGatewayClient(app.amqp);
const interactions = getDiscordInteractionStreamChannel(app.amqp);

await using _service = await init({
    gateway,
    interactions,
    partitionCount,
    partitionId
});

await app.waitForExit();
