import type { AmqpChannel } from '@blargbot/amqp';
import { AmqpConnection } from '@blargbot/amqp';
import type { Configuration } from '@blargbot/config';
import { BaseUtilities } from '@blargbot/core';
import { Database } from '@blargbot/database';
import * as Formatting from '@blargbot/formatting';
import type { Logger } from '@blargbot/logger';
import { MarkdownDumpClient } from '@blargbot/markdown-dump';
import { Iterable } from '@blargbot/util';
import * as eris from 'eris';

import * as transformers from './transformers/index.js';

export interface BaseClientOptions {
    readonly logger: Logger;
    readonly config: Configuration;
    readonly formatterOptions?: Formatting.FormatStringCompilerOptions;
    readonly discordConfig: eris.ClientOptions;
    readonly fetch: typeof fetch;
}

export class BaseClient {
    #owners: readonly string[] = [];
    public readonly logger: Logger;
    public readonly config: Configuration;
    public readonly util: BaseUtilities;
    public readonly formatCompiler: Formatting.IFormatStringCompiler;
    public readonly database: Database;
    public readonly discord: eris.Client;
    public readonly amqp: AmqpChannel;
    public readonly fetch: typeof fetch;
    public readonly dumps: MarkdownDumpClient;
    public get ownerIds(): readonly string[] { return this.#owners; }

    public constructor(options: BaseClientOptions) {
        this.logger = options.logger;
        this.config = options.config;
        this.fetch = options.fetch;
        this.amqp = new AmqpConnection(options.config.amqp.url, {
            logger: options.logger
        }).createChannel();
        this.formatCompiler = new Formatting.FormatStringCompiler({
            middleware: [...options.formatterOptions?.middleware ?? [], new Formatting.CacheMiddleware()],
            transformers: {
                ...Formatting.transformers,
                ...transformers,
                ...options.formatterOptions?.transformers
            }
        });
        let token = this.config.discord.token;
        if (!token.startsWith('Bot '))
            token = `Bot ${token}`;
        this.discord = new eris.Client(token, options.discordConfig);
        this.database = new Database({
            logger: this.logger,
            rethink: this.config.rethink,
            cassandra: this.config.cassandra,
            postgres: this.config.postgres,
            airtable: this.config.airtable,
            shouldCacheGuild: id => this.discord.guilds.has(id),
            shouldCacheUser: id => this.discord.users.has(id)
        });
        this.dumps = new MarkdownDumpClient(this.amqp);

        this.util = new BaseUtilities(this);
    }

    protected async connectDiscordGateway(): Promise<void> {
        const firstShard = this.discord.options.firstShardID ?? 0;
        const lastShard = this.discord.options.lastShardID ?? 0;
        const shards = Iterable.range(firstShard, lastShard - firstShard + 1);
        const remainingShards = new Set(shards);
        await Promise.all([
            new Promise(resolve => this.discord.once('ready', resolve)).then(() => this.logger.init('discord connected')),
            createShardReadyWaiter(this.discord, remainingShards, this.logger),
            this.discord.connect()
        ]);
    }

    public async start(): Promise<void> {
        await this.database.connect().then(() => this.logger.init('database connected'));
        const application = await this.discord.getOAuthApplication();
        this.#owners = application.team?.members.filter(m => m.membership_state === eris.OAuthTeamMemberState.ACCEPTED).map(m => m.user.id)
            ?? [application.owner.id];
        this.logger.init('Loaded', this.#owners, 'user(s) as owners');
    }
}

function createShardReadyWaiter(discord: eris.Client, shards: Set<number>, logger: Logger): Promise<void> {
    return new Promise(res => {
        function shardReady(shardId: number): void {
            if (!shards.delete(shardId))
                return;

            if (shards.size > 0)
                return logger.info('Shard', shardId, 'is ready. Remaining shards: [', ...[...shards].flatMap(s => [s, ',']).slice(0, -1), ']');

            discord.off('shardReady', shardReady);
            logger.info('Shard', shardId, 'is ready. All shards ready');
            res();
        }

        discord.on('shardReady', shardReady);
    });
}
