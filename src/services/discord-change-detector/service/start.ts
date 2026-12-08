import { createApp } from '@blargbot/app-host';
import { PostgresDb } from '@blargbot/database';
import { getDiscordChangeEventChannel } from '@blargbot/discord-change-detector-amqp';
import { DiscordGatewayClient } from '@blargbot/discord-gateway';

import { DiscordCacheRepository } from './DiscordCacheRepository.js';
import { init } from './init.js';

const partitionCount = Number(process.env['APP_PARTITION_COUNT'] ?? '1');
const partitionId = Number(process.env['APP_PARTITION_ID'] ?? '0');
await using app = createApp({ workerId: `${partitionId}/${partitionCount}` });

await using events = getDiscordChangeEventChannel(app.amqp);
await using gateway = new DiscordGatewayClient(app.amqp);
await using postgres = new PostgresDb(app.config.postgres, app.logger);
const store = new DiscordCacheRepository(postgres);
await postgres.connect();

await using _service = await init({
    store,
    events,
    gateway,
    partitionCount,
    partitionId
});

await app.waitForExit();
