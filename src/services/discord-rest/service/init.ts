import type { ConfigurationRoot, Logger } from '@blargbot/app-host';
import type { DiscordRestChannel } from '@blargbot/discord-rest-common';
import type { RestManager } from '@discordeno/rest';

import { consumeRestProxyMessages } from './consumeRestProxyMessages.js';

export interface Options {
    readonly rest: DiscordRestChannel;
    readonly discord: RestManager;
    readonly logger: Logger;
    readonly config: ConfigurationRoot;
}

export async function init(options: Options): Promise<AsyncDisposable> {
    const { rest, discord, logger, config } = options;

    const configWatched = config.watch(cfg => {
        if (discord.token !== cfg.discord.token) {
            discord.token = cfg.discord.token;
            logger.warn('Discord token has been updated.');
        }
    });

    const consume = await consumeRestProxyMessages({ channel: rest, discord });

    return {
        async [Symbol.asyncDispose]() {
            using _0 = configWatched;
            await using _1 = consume;
        }
    };
}
