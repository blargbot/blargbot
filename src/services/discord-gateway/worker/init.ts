import type { Logger } from '@blargbot/app-host';
import type { DiscordGatewayChannel, DiscordGatewayOrchestrationChannel } from '@blargbot/discord-gateway-amqp';
import { usingInterval } from '@blargbot/util';

import { partitionMessage } from './partitionMessage.js';
import type { ShardManager } from './ShardManager.js';

export interface Options {
    readonly orchestration: DiscordGatewayOrchestrationChannel;
    readonly gateway: DiscordGatewayChannel;
    readonly shards: ShardManager;
    readonly logger: Logger;
}

export async function init(options: Options): Promise<AsyncDisposable> {
    const { orchestration, gateway, shards, logger } = options;

    shards.handleGatewayMessage(async request => void await Promise.all(partitionMessage(request)
        .map(({ message, key }) => gateway.publish(message, message.t, key))
    ));
    shards.handlePermitIdentify(request => orchestration.permitIdentify(request));
    shards.handlePostStats(request => orchestration.postStats(request));
    const handles = await Promise.all([
        orchestration.handleSendToGateway(request => shards.send(request)),
        orchestration.handleIdentifyShard(request => shards.identify(request)),
        orchestration.handleSwitchShards(request => shards.switchShards(request)),
        orchestration.handlePruneShards(() => shards.pruneShards()),
        orchestration.handleSetPresence(request => shards.setPresence(request)),
        orchestration.handleKillWorker(request => {
            if (request.workerId === shards.id)
                process.kill(process.pid, 'SIGTERM');
        })
    ]);

    const postStats = usingInterval(tickPostStats, 5_000);
    tickPostStats();

    return {
        async [Symbol.asyncDispose]() {
            using _0 = postStats;
            await Promise.all(handles.map(h => h[Symbol.asyncDispose]()));
        }
    };

    function tickPostStats(): void {
        shards.postStats().catch(err => logger.error('Error while posting stats', err));
    }
}
