import type { Logger } from '@blargbot/app-host';
import type { DiscordGatewayChannel, DiscordGatewayOrchestrationChannel } from '@blargbot/discord-gateway-amqp';
import { usingInterval } from '@blargbot/util';

import type { ShardManager } from './ShardManager.js';

export interface Options {
    readonly orchestration: DiscordGatewayOrchestrationChannel;
    readonly gateway: DiscordGatewayChannel;
    readonly shards: ShardManager;
    readonly logger: Logger;
    readonly workerId: string;
}

export async function init(options: Options): Promise<AsyncDisposable> {
    const { orchestration, gateway, shards, workerId, logger } = options;

    shards.handleGatewayMessage(async request => await gateway.dispatch(request.t, request));
    shards.handlePermitIdentify(request => orchestration.permitIdentify(request));
    shards.handlePostStats(request => orchestration.clusterStats(request));
    const promises = [
        orchestration.sendGatewayEvent.handle([workerId], request => shards.send(request)),
        orchestration.requestIdentify.handle([workerId], request => shards.identify(request)),
        orchestration.killWorker.handle([workerId], () => void process.kill(process.pid, 'SIGTERM')),
        orchestration.switchShards.handle(request => shards.switchShards(request)),
        orchestration.pruneShards.handle(() => shards.pruneShards()),
        orchestration.setPresence.handle(request => shards.setPresence(request))
    ];
    const scope = new AsyncDisposableStack();
    scope.use(usingInterval(tickPostStats, 5_000));
    await Promise.all(promises.map(async p => scope.use(await p)));

    tickPostStats();

    return scope;

    function tickPostStats(): void {
        shards.postStats().catch(err => logger.error('Error while posting stats', err));
    }
}
