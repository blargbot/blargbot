import type { Logger } from '@blargbot/app-host';
import type { DiscordGatewayChannel, DiscordGatewayOrchestrationChannel } from '@blargbot/discord-gateway-common';

import type { ShardManager } from './ShardManager.js';

export interface Options {
    readonly orchestration: DiscordGatewayOrchestrationChannel;
    readonly gateway: DiscordGatewayChannel;
    readonly shards: ShardManager;
    readonly logger: Logger;
    readonly workerId: string;
}

export function init(options: Options): AsyncDisposable {
    const { orchestration, gateway, shards, workerId, logger } = options;

    shards.handleGatewayMessage(async request => {
        const promises = [gateway.dispatch(request)];
        switch (request.t) {
            case 'MESSAGE_CREATE':
                promises.push(gateway.emitMessage(request.d));
                break;
            case 'MESSAGE_REACTION_ADD':
                promises.push(gateway.emitReaction(request.d));
                break;
            case 'INTERACTION_CREATE':
                promises.push(gateway.emitInteraction(request.d));
                break;
        }
        await Promise.all(promises);
    });
    shards.handlePermitIdentify(request => orchestration.permitIdentify(request));
    shards.handlePostStats(request => orchestration.clusterStats(request));
    const scope = new AsyncDisposableStack();
    scope.use(orchestration.sendEvent.handle(workerId, request => shards.send(request)));
    scope.use(orchestration.requestIdentify.handle(workerId, request => shards.identify(request)));
    scope.use(orchestration.killWorker.handle(workerId, () => void process.kill(process.pid, 'SIGTERM')));
    scope.use(orchestration.switchShards.handle(request => shards.switchShards(request)));
    scope.use(orchestration.pruneShards.handle(() => shards.pruneShards()));
    scope.use(orchestration.setPresence.handle(request => shards.setPresence(request)));
    scope.use(setInterval(tickPostStats, 5_000));

    tickPostStats();

    return scope;

    function tickPostStats(): void {
        shards.postStats().catch(err => logger.error('Error while posting stats', err));
    }
}
