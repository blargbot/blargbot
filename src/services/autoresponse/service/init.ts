import type { BBTagClient, ExecuteBBTagRequest } from '@blargbot/bbtag-runner';
import decancer from '@blargbot/decancer';
import type { DiscordGatewayClient } from '@blargbot/discord-gateway';
import type { GuildFilteredAutoresponse, GuildStore, GuildTriggerTag } from '@blargbot/domain';
import type { AsyncRegexRunner } from '@blargbot/util';
import type { RestManager } from '@discordeno/rest';

export interface Options {
    readonly gateway: DiscordGatewayClient;
    readonly bbtag: BBTagClient;
    readonly discord: RestManager;
    readonly partitionCount: number;
    readonly partitionId: number;
    readonly database: GuildStore;
    readonly asyncRegex: AsyncRegexRunner;
}

export async function init(options: Options): Promise<AsyncDisposable> {
    const { gateway, bbtag, discord, asyncRegex, database, partitionCount, partitionId } = options;

    const messages = await gateway.getCategory('autoresponse', ['MESSAGE_CREATE'], partitionCount);
    const consumer = await messages.subscribe(partitionId, async dispatch => {
        const message = dispatch.d;
        if (message.guild_id === undefined)
            return;

        const args = {
            guildId: BigInt(message.guild_id),
            channelId: BigInt(message.channel_id),
            messageId: BigInt(message.id),
            userId: BigInt(message.author.id)
        };

        const { everything = null, filtered } = await database.getAutoresponses(message.guild_id) ?? {};
        if (filtered !== undefined) {
            const matched = await Promise.all(Object.entries(filtered)
                .map(async ([id, tag = null]) => {
                    if (tag === null)
                        return false;

                    const input = await match(tag, message.content);
                    if (input === null)
                        return false;

                    await execute({
                        id,
                        tag,
                        ...args,
                        runtimeTier: 'reduced',
                        silent: false,
                        source: `autoresponse \`${id}\``,
                        input
                    });
                    return true;
                }));
            if (matched.includes(true))
                return;
        }

        if (everything !== null) {
            await execute({
                id: 'everything',
                tag: everything,
                ...args,
                runtimeTier: 'strict',
                silent: true,
                source: 'everything autoresponse',
                input: message.content
            });
        }

    });

    return {
        async [Symbol.asyncDispose]() {
            await using _0 = consumer;
        }
    };

    async function execute(options: ExecuteOptions): Promise<void> {
        const guild = await discord.getGuild(options.guildId);

        await bbtag.execute({
            runtimeTier: options.runtimeTier,
            tagName: `_autoresponse_${options.id}`,
            source: options.source,
            guildId: options.guildId,
            messageId: options.messageId,
            channelId: options.channelId,
            userId: options.userId,
            input: options.input,
            flagDefinitions: [],
            silent: options.silent,
            isCC: true,
            canPing: true,
            tagVars: false,
            authorId: typeof options.tag.author === 'string' ? BigInt(options.tag.author) : undefined,
            authorizerId: BigInt(options.tag.authorizer ?? options.tag.author ?? guild.ownerId),
            cooldownMs: 0,
            prefix: undefined
        });
    }

    async function match(autoresponse: GuildFilteredAutoresponse, content: string): Promise<string | string[] | null> {
        let c = content;
        if (autoresponse.decancer === true)
            c = decancer(c);
        if (autoresponse.regex) {
            const regex = toRegex(autoresponse.term);
            if (regex === undefined)
                return null;
            return await asyncRegex.match(regex, c);
        } else if (content.toLowerCase().includes(autoresponse.term.toLowerCase())) {
            return content;
        }

        return null;

    }

}

interface ExecuteOptions {
    readonly source: string;
    readonly id: string;
    readonly messageId: bigint;
    readonly guildId: bigint;
    readonly channelId: bigint;
    readonly userId: bigint;
    readonly tag: GuildTriggerTag;
    readonly silent: boolean;
    readonly runtimeTier: ExecuteBBTagRequest['runtimeTier'];
    readonly input: string | string[];
}

function toRegex(pattern: string): RegExp | undefined {
    if (pattern.startsWith('/'))
        pattern = pattern.slice(1);
    const splitAt = pattern.lastIndexOf('/');
    if (splitAt === -1)
        return undefined;
    const body = pattern.slice(0, splitAt);
    const flags = pattern.slice(splitAt + 1);
    if (!/^[igmsuy]*$/i.test(flags))
        return undefined;

    try {
        return new RegExp(body, flags);
    } catch {
        return undefined;
    }
}
