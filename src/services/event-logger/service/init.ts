import type { AmqpConnection } from '@blargbot/amqp';
import { Codec } from '@blargbot/app-host';
import type { DiscordGatewayClient } from '@blargbot/discord-gateway';
import type { IFormatter } from '@blargbot/formatting';
import type { EventLogConfig, GuildSettingsClient } from '@blargbot/settings';
import type { Translator } from '@blargbot/translations';
import { AsyncCache } from '@blargbot/util';
import type { RestManager } from '@discordeno/rest';
import type { DiscordEmbed } from '@discordeno/types';

import { ChangeFeed } from './ChangeFeed.js';
import type { DiscordCacheRepository } from './db/DiscordCacheRepository.js';
import type { MessageLogService } from './eventStream.js';

export interface Options {
    readonly amqp: AmqpConnection;
    readonly database: DiscordCacheRepository;
    readonly chatlog: MessageLogService;
    readonly translator: Translator;
    readonly discord: RestManager;
    readonly gateway: DiscordGatewayClient;
    readonly settings: GuildSettingsClient;
    readonly partitionCount: number;
    readonly partitionId: number;
}

export async function init(options: Options): Promise<AsyncDisposable> {
    await using scope = new AsyncDisposableStack();
    const { amqp, settings, discord, gateway, translator, database, chatlog, partitionCount, partitionId } = options;

    const guildConfigs = scope.use(new AsyncCache({
        resolve: loadGuildConfig,
        sweepInterval: 10_000,
        ttl: 60_000
    }));

    const changeFeed = scope.use(new ChangeFeed(database, chatlog, guildConfigs));
    const deltaPartition = gateway.partition('event-logger', Object.keys(changeFeed.handlers), partitionCount);
    await deltaPartition.assert();

    const publishEvent = scope.use(amqp.createPublisher({
        queues: [{ queue: 'discord-event-logger', durable: true }]
    }));
    scope.use(amqp.createConsumer({
        queue: 'discord-event-logger',
        queueOptions: { durable: true }
    }, async message => {
        const { channelId, embed } = eventLogMessage.decode(message.rawBody);
        await discord.sendMessage(channelId, { embeds: [embed] });
    }));
    scope.use(deltaPartition.consume(partitionId, async message => {
        const events = await changeFeed.handlers[message.t](message.d as never);
        void (async () => {
            const publishes = [];
            for await (const event of events) {
                const publish = publishEvent.send(
                    eventLogMessage.encode(event),
                    {
                        routingKey: 'discord-event-logger'
                    }
                );
                publish.catch(() => { });
                publishes.push(publish);
            }
            await Promise.allSettled(publishes);
        })().catch(() => { });
    }, { exclusive: true }));
    scope.use(settings.watch({ keys: ['language'] }, async update => {
        const state = await guildConfigs.peek(update.guildId);
        if (state !== undefined)
            state.formatter = translator.getLocale(update.value ?? 'en');
    }));
    scope.use(settings.watchEventLog({}, async update => {
        const state = await guildConfigs.peek(update.guildId);
        if (state === undefined)
            return;

        switch (update.type) {
            case 'general': {
                const action = update.channelId !== null ? 'set' : 'delete';
                state.eventChannels[action](update.event, update.channelId!);
                break;
            }
            case 'role': {
                const action = update.channelId !== null ? 'set' : 'delete';
                state.eventChannels[action](`role:${update.roleId}`, update.channelId!);
                break;
            }
            case 'ignores': {
                const action = update.ignore ? 'add' : 'delete';
                update.userIds.forEach(id => state.ignoreUsers[action](id));
            }
        }
    }));

    return scope.move();

    async function loadGuildConfig(guildId: bigint): Promise<GuildConfig> {
        return {
            ...await settings.getEventLog(guildId),
            formatter: translator.getLocale(await settings.get(guildId, 'language') ?? 'en')
        };
    }
}

interface GuildConfig extends EventLogConfig {
    formatter: IFormatter;
}

const eventLogMessage = Codec.object({
    channelId: Codec.uint64,
    embed: Codec.unknown() as Codec<DiscordEmbed>
});
