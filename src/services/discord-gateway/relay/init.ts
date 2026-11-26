import type { DiscordGatewayChannel } from '@blargbot/discord-gateway-amqp';

import { relayMessage } from './relayMessage.js';

export interface Options {
    readonly gateway: DiscordGatewayChannel;
}

export async function init(options: Options): Promise<AsyncDisposable> {
    const { gateway } = options;
    const dedupe = await gateway.handleDeduped(async (raw) => {
        await Promise.all(
            relayMessage(raw)
                .map(([message, key]) => gateway.publish(message, message.t, key))
        );
    });

    return {
        async [Symbol.asyncDispose]() {
            await using _0 = dedupe;
        }
    };
}
