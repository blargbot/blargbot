import type { DiscordGatewayClient } from '@blargbot/discord-gateway';
import type { ChatLogMessage, ChatLogStore } from '@blargbot/domain';
import { ChatLogType } from '@blargbot/domain';
import type { GuildSettingsClient } from '@blargbot/settings';
import { AsyncCache } from '@blargbot/util';

export interface Options {
    readonly chatlogs: ChatLogStore;
    readonly gateway: DiscordGatewayClient;
    readonly settings: GuildSettingsClient;
    readonly partitionCount: number;
    readonly partitionId: number;
}

export async function init(options: Options): Promise<AsyncDisposable> {
    await using scope = new AsyncDisposableStack();
    const { chatlogs, settings, gateway, partitionCount, partitionId } = options;

    const events = scope.use(gateway.partition('chat-logger', [
        'MESSAGE_CREATE',
        'MESSAGE_UPDATE',
        'MESSAGE_DELETE',
        'MESSAGE_DELETE_BULK'
    ], partitionCount));
    await events.assert();

    const guildConfigs = scope.use(new AsyncCache({
        resolve: loadGuildConfig,
        sweepInterval: 10_000,
        ttl: 60_000
    }));

    scope.use(settings.watch({ keys: ['makelogs'] }, async ({ guildId, value }) => {
        const state = await guildConfigs.peek(guildId);
        if (state === undefined)
            return;

        state.enabled = value ?? false;
    }));

    scope.use(events.consume(partitionId, async ({ t, d }) => {
        const guildId = d.guild_id;
        if (guildId === undefined)
            return;

        const config = await guildConfigs.get(BigInt(guildId));
        if (!config.enabled)
            return;

        let entries: Array<ChatLogMessage | undefined>;
        let type: ChatLogType | undefined;
        switch (t) {
            case 'MESSAGE_CREATE':
                type = ChatLogType.CREATE;
            // fallthrough
            case 'MESSAGE_UPDATE':
                type ??= ChatLogType.UPDATE;
                entries = [{
                    msgid: d.id,
                    channelid: d.channel_id,
                    guildid: guildId,
                    userid: d.author.id,
                    content: d.content,
                    embeds: d.embeds,
                    attachments: d.attachments.map(a => a.url)
                }];
                break;
            case 'MESSAGE_DELETE':
                type = ChatLogType.DELETE;
                entries = [await chatlogs.getByMessageId(d.id)];
                break;
            case 'MESSAGE_DELETE_BULK':
                type = ChatLogType.DELETE;
                entries = await Promise.all(d.ids.map(id => chatlogs.getByMessageId(id)));
        }
        await Promise.all(entries.filter(x => x !== undefined).map(x => chatlogs.add(x, type)));
    }));

    return scope.move();

    async function loadGuildConfig(guildId: bigint): Promise<GuildConfig> {
        return {
            enabled: await settings.get(guildId, 'makelogs') ?? false
        };
    }
}

interface GuildConfig {
    enabled: boolean;
}
