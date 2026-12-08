import type { DiscordChangeEventChannel } from '@blargbot/discord-change-detector-amqp';
import type { DiscordGatewayClient } from '@blargbot/discord-gateway';

import type { DiscordCacheRepository } from './DiscordCacheRepository.js';
import handlers from './handlers/index.js';

export interface Options {
    readonly store: DiscordCacheRepository;
    readonly gateway: DiscordGatewayClient;
    readonly events: DiscordChangeEventChannel;
    readonly partitionCount: number;
    readonly partitionId: number;
}

export async function init(options: Options): Promise<AsyncDisposable> {
    const { store, gateway, events, partitionCount, partitionId } = options;
    const stack = new AsyncDisposableStack();

    const partition = gateway.partition('discord-cache', Object.keys(handlers), partitionCount);
    await partition.assert();
    stack.use(await partition.handle(partitionId, async (e) => {
        const results = [];
        for await (const event of await handlers[e.t](e.d as never, store) ?? [])
            results.push(event);

        await Promise.all(results.map(e => events.publish(e.event, e)));
    }));

    return {
        async [Symbol.asyncDispose]() {
            await stack.disposeAsync();
        }
    };
}
