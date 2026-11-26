import { env } from 'node:process';

import { createApp } from '@blargbot/app-host';
import { DiscordGatewayClient } from '@blargbot/discord-gateway';
import { getDiscordReactionStreamChannel } from '@blargbot/discord-reaction-stream-amqp';

import { init } from './init.js';

const partitionCount = Number(env['APP_PARTITION_COUNT'] ?? '1');
const partitionId = Number(env['APP_PARTITION_ID'] ?? '0');
await using app = createApp({ workerId: `${partitionId}/${partitionCount - 1}` });

const gateway = new DiscordGatewayClient(app.amqp);
const reactions = getDiscordReactionStreamChannel(app.amqp);

await using _service = await init({
    gateway,
    reactions,
    partitionCount,
    partitionId
});

await app.waitForExit();
