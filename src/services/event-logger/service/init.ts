import type { DiscordChangeEventClient } from '@blargbot/discord-change-detector';
import type { EventLogConfig, GuildSettingsClient } from '@blargbot/settings';
import { usingInterval } from '@blargbot/util';
import type { RestManager } from '@discordeno/rest';

export interface Options {
    readonly changes: DiscordChangeEventClient;
    readonly discord: RestManager;
    readonly settings: GuildSettingsClient;
    readonly partitionCount: number;
    readonly partitionId: number;
}

export async function init(options: Options): Promise<AsyncDisposable> {
    await using scope = new AsyncDisposableStack();
    const { settings, discord, changes, partitionCount, partitionId } = options;

    const events = scope.use(changes.partition('event-logger', undefined, partitionCount));
    await events.assert();

    const activeGuilds = new Map<bigint, GuildConfig>();
    const queryGuilds = new Map<bigint, Promise<GuildConfig>>();

    scope.use(await settings.watchEventLog({}, async update => {
        const state = activeGuilds.get(update.guildId) ?? await queryGuilds.get(update.guildId);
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
                state.roleChannels[action](update.roleId, update.channelId!);
                break;
            }
            case 'ignores': {
                const action = update.ignore ? 'add' : 'delete';
                update.userIds.forEach(id => state.ignoreUsers[action](id));
            }
        }
    }));

    scope.use(usingInterval(() => {
        const cutoff = performance.now() - 60_000; // no messages in 60s
        for (const [guildId, state] of activeGuilds)
            if (state.lastMessageTimestamp < cutoff)
                activeGuilds.delete(guildId);
    }, 10_000));

    scope.use(await events.handle(partitionId, async (e) => {
        const config = activeGuilds.get(e.guildId) ?? await queryGuilds.getOrInsertComputed(e.guildId, loadGuildConfig);

        switch (e.event) {
            case 'user-changed'
        }
    }));

    return scope.move();

    async function loadGuildConfig(guildId: bigint): Promise<GuildConfig> {
        try {
            const result = {
                ...await settings.getEventLog(guildId),
                lastMessageTimestamp: performance.now()
            };
            activeGuilds.set(guildId, result);
            return result;
        } finally {
            queryGuilds.delete(guildId);
        }
    }
}

interface GuildConfig extends EventLogConfig {
    lastMessageTimestamp: number;
}
