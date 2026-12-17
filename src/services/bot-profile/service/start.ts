import { readFile } from 'node:fs/promises';

import { createApp } from '@blargbot/app-host';
import { DiscordGatewayClient } from '@blargbot/discord-gateway';
import { installRequestHandler } from '@blargbot/discord-rest';
import { createRestManager } from '@discordeno/rest';

import type activities from './activities.json';
import { init } from './init.js';
import type profilesJson from './profiles.json';

await using app = createApp();

await using gateway = new DiscordGatewayClient(app.amqp);
await using discord = installRequestHandler(createRestManager({
    token: app.config.discord.token,
    applicationId: app.config.discord.applicationId,
    logger: app.logger
}), app.amqp);

await using _service = init({
    activities: await loadActivities(),
    profiles: await loadProfiles(app.config.general.isProd === true ? 'prd' : 'dev'),
    discord,
    gateway,
    logger: app.logger
});

await app.ready();

await app.waitForExit();

async function loadProfiles<K extends keyof typeof profilesJson>(mode: K): Promise<typeof profilesJson[K]> {
    const json = await readFile('./profiles.json', { encoding: 'utf8' });
    const root = JSON.parse(json) as typeof profilesJson;
    return root[mode];
}

async function loadActivities(): Promise<typeof activities> {
    const json = await readFile('./activities.json', { encoding: 'utf8' });
    return JSON.parse(json) as typeof activities;
}
