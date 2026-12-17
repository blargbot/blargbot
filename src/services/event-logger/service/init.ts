import type { AmqpConnection } from '@blargbot/amqp';
import { Codec } from '@blargbot/app-host';
import type { DiscordGatewayClient } from '@blargbot/discord-gateway';
import type { Formatter, IFormatter } from '@blargbot/formatting';
import type { EventLogConfig, GuildSettingsClient } from '@blargbot/settings';
import { AsyncCache } from '@blargbot/util';
import type { RestManager } from '@discordeno/rest';
import type { DiscordEmbed } from '@discordeno/types';

import type { DiscordCacheRepository } from './db/DiscordCacheRepository.js';
import type { MessageLogService } from './eventStream.js';
import { handlers } from './handlers.js';

export interface Options {
    readonly amqp: AmqpConnection;
    readonly database: DiscordCacheRepository;
    readonly chatlog: MessageLogService;
    readonly formaterSource: (locale: string) => Formatter;
    readonly discord: RestManager;
    readonly gateway: DiscordGatewayClient;
    readonly settings: GuildSettingsClient;
    readonly partitionCount: number;
    readonly partitionId: number;
}

export async function init(options: Options): Promise<AsyncDisposable> {
    await using scope = new AsyncDisposableStack();
    const { amqp, settings, discord, gateway, formaterSource, database, chatlog, partitionCount, partitionId } = options;

    const gatewayPartition = gateway.partition('event-logger', Object.keys(handlers), partitionCount);
    await gatewayPartition.assert();

    const guildConfigs = scope.use(new AsyncCache({
        resolve: loadGuildConfig,
        sweepInterval: 10_000,
        ttl: 60_000
    }));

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

    scope.use(gatewayPartition.consume(partitionId, async message => {
        for await (const event of await handlers[message.t]({
            payload: message.d as never,
            database,
            config: guildConfigs,
            chatlog
        })) {
            await publishEvent.send(
                eventLogMessage.encode(event),
                { routingKey: 'discord-event-logger' }
            );
        }
    }, { exclusive: true }));
    scope.use(settings.watch({ keys: ['language'] }, async update => {
        const state = await guildConfigs.peek(update.guildId);
        if (state !== undefined)
            state.formatter = formaterSource(update.value ?? 'en');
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
            formatter: formaterSource(await settings.get(guildId, 'language') ?? 'en')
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
