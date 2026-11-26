import { env } from 'node:process';

import { createApp } from '@blargbot/app-host';
import { DiscordGatewayClient } from '@blargbot/discord-gateway';
import { getDiscordMessageStreamChannel } from '@blargbot/discord-message-stream-amqp';

import { init } from './init.js';

const partitionCount = Number(env['APP_PARTITION_COUNT'] ?? '1');
const partitionId = Number(env['APP_PARTITION_ID'] ?? '0');
await using app = createApp({ workerId: `${partitionId}/${partitionCount - 1}` });

const gateway = new DiscordGatewayClient(app.amqp);
const messages = getDiscordMessageStreamChannel(app.amqp);

await using _service = await init({
    gateway,
    messages,
    partitionCount,
    partitionId
});

await app.waitForExit();
