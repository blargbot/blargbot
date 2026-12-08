import type { Configuration, Logger } from '@blargbot/app-host';
import type { DiscordGatewayOrchestrationChannel } from '@blargbot/discord-gateway-amqp';
import { createGatewayManager } from '@discordeno/gateway';
import type { RestManager } from '@discordeno/rest';
import { GatewayIntents } from '@discordeno/types';

import { installDistributedSharding } from './installDistributedSharding.js';

export interface Options {
    readonly orchestration: DiscordGatewayOrchestrationChannel;
    readonly discord: RestManager;
    readonly config: Configuration;
    readonly logger: Logger;
}

export async function init(options: Options): Promise<AsyncDisposable> {
    const { orchestration, discord, config, logger } = options;

    const botInfo = await discord.getGatewayBot();
    const gateway = createGatewayManager({
        token: config.discord.token,
        intents: GatewayIntents.Guilds
            | GatewayIntents.GuildMembers
            | GatewayIntents.GuildModeration
            | GatewayIntents.GuildPresences
            | GatewayIntents.GuildMessages
            | GatewayIntents.MessageContent
            | GatewayIntents.GuildMessageReactions
            | GatewayIntents.GuildExpressions
            | GatewayIntents.DirectMessages
            | GatewayIntents.DirectMessageReactions,
        connection: botInfo,
        totalShards: botInfo.shards,
        logger,
        resharding: {
            enabled: true,
            shardsFullPercentage: 80,
            checkInterval: 8 * 60 * 60_000,
            getSessionInfo: discord.getGatewayBot
        }
    });
    const sharding = await installDistributedSharding({
        gateway,
        channel: orchestration,
        clusterTimeoutMs: 15_000,
        topologyDebounceMs: 15_000,
        pruneDelayMs: 60_000
    });

    await gateway.spawnShards();
    gateway.resharding.checkIntervalId?.unref();

    return {
        async [Symbol.asyncDispose]() {
            await using _0 = sharding;
        }
    };
}
