import type { DiscordGatewayClient } from '@blargbot/discord-gateway';
import type { ChatLogMessage, ChatLogStore } from '@blargbot/domain';
import { ChatLogType } from '@blargbot/domain';
import { usingInterval } from '@blargbot/util';

import type { GuildSettingsClient } from '../../../packages/settings/GuildSettingsClient.js';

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

    const activeGuilds = new Map<bigint, GuildConfig>();
    const queryGuilds = new Map<bigint, Promise<GuildConfig>>();

    scope.use(await settings.watch({ keys: ['makelogs'] }, async ({ guildId, value }) => {
        const state = activeGuilds.get(guildId) ?? await queryGuilds.get(guildId);
        if (state === undefined)
            return;

        state.enabled = value ?? false;
    }));

    scope.use(usingInterval(() => {
        const cutoff = performance.now() - 60_000; // no messages in 60s
        for (const [guildId, state] of activeGuilds)
            if (state.lastMessageTimestamp < cutoff)
                activeGuilds.delete(guildId);
    }, 10_000));

    scope.use(await events.handle(partitionId, async ({ t, d }) => {
        const guildId = d.guild_id;
        if (guildId === undefined)
            return;

        const key = BigInt(guildId);
        const config = activeGuilds.get(key) ?? await queryGuilds.getOrInsertComputed(key, loadGuildConfig);
        config.lastMessageTimestamp = performance.now();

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
        try {
            const result = {
                enabled: await settings.get(guildId, 'makelogs') ?? false,
                lastMessageTimestamp: performance.now()
            };
            activeGuilds.set(guildId, result);
            return result;
        } finally {
            queryGuilds.delete(guildId);
        }
    }
}

interface GuildConfig {
    enabled: boolean;
    lastMessageTimestamp: number;
}
