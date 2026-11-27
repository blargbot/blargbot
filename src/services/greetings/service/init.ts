import type { BBTagClient } from '@blargbot/bbtag-runner';
import type { DiscordGatewayClient } from '@blargbot/discord-gateway';
import type { GuildStore, GuildTriggerTag } from '@blargbot/domain';
import type { RestManager } from '@discordeno/rest';

export interface Options {
    readonly gateway: DiscordGatewayClient;
    readonly discord: RestManager;
    readonly bbtag: BBTagClient;
    readonly database: GuildStore;
    readonly partitionCount: number;
    readonly partitionId: number;
}

export async function init(options: Options): Promise<AsyncDisposable> {
    const { gateway, bbtag, database, discord, partitionCount, partitionId } = options;

    const greetings = await gateway.getCategory('greetings.join', ['GUILD_MEMBER_ADD'], partitionCount);
    const farewells = await gateway.getCategory('greetings.leave', ['GUILD_MEMBER_REMOVE'], partitionCount);

    const greetingConsumer = await greetings.subscribe(partitionId, async dispatch => await execute({
        source: 'greeting',
        tagName: 'greet',
        guildId: BigInt(dispatch.d.guild_id),
        userId: BigInt(dispatch.d.user.id),
        tag: await database.getGreeting(dispatch.d.guild_id)
    }));

    const farewellConsumer = await farewells.subscribe(partitionId, async dispatch => await execute({
        source: 'farewell',
        tagName: 'farewell',
        guildId: BigInt(dispatch.d.guild_id),
        userId: BigInt(dispatch.d.user.id),
        tag: await database.getFarewell(dispatch.d.guild_id)
    }));

    return {
        async [Symbol.asyncDispose]() {
            await using _0 = greetingConsumer;
            await using _1 = farewellConsumer;
        }
    };

    async function execute(options: ExecuteOptions): Promise<void> {
        if (options.tag === undefined)
            return;

        const channelId = await database.getSetting(`${options.guildId}`, `${options.tagName}chan`);
        if (channelId === undefined)
            return;

        try {
            await discord.getChannel(channelId);
        } catch { return; }

        const guild = await discord.getGuild(options.guildId);

        await bbtag.execute({
            runtimeTier: 'elevated',
            tagName: options.tagName,
            source: options.source,
            guildId: options.guildId,
            channelId: BigInt(channelId),
            userId: options.userId,
            input: '',
            flagDefinitions: [],
            silent: false,
            isCC: true,
            canPing: true,
            tagVars: false,
            authorId: typeof options.tag.author === 'string' ? BigInt(options.tag.author) : undefined,
            authorizerId: BigInt(options.tag.authorizer ?? options.tag.author ?? guild.ownerId),
            cooldownMs: 0,
            prefix: undefined,
            messageId: undefined
        });
    }
}

interface ExecuteOptions {
    readonly source: string;
    readonly tagName: 'greet' | 'farewell';
    readonly guildId: bigint;
    readonly userId: bigint;
    readonly tag: GuildTriggerTag | undefined;
}
