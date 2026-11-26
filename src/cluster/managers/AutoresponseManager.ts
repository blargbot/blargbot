import type { Cluster, WhitelistResponse } from '@blargbot/cluster';
import { guard, humanize } from '@blargbot/cluster';
import { FormattableMessageContent, zodStringToJson } from '@blargbot/core';
import type { GuildTriggerTag } from '@blargbot/domain';
import type eris from 'eris';
import z from 'zod';

import { EverythingAutoResponseLimit } from '../bbtagLimits/EverythingAutoResponseLimit.js';
import { GeneralAutoResponseLimit } from '../bbtagLimits/GeneralAutoResponseLimit.js';
import { templates } from '../text.js';

export class AutoresponseManager {
    readonly #guilds: Set<string>;
    readonly #debugOutput: Record<string, { channelId: string; messageId: string; } | undefined>;
    #executionCounts?: Record<string, number | undefined>;
    readonly #cluster: Cluster;

    public get guilds(): ReadonlySet<string> { return this.#guilds; }

    public constructor(cluster: Cluster) {
        this.#guilds = new Set();
        this.#debugOutput = {};
        this.#executionCounts = {};
        this.#cluster = cluster;

        setInterval(() => {
            if (this.#executionCounts !== undefined) {
                cluster.logger.info('Autoresponse usage summary', this.#executionCounts);
                this.#executionCounts = undefined;
            }
        }, 60000);
    }

    #logAutoresponses(guildId: string, arId: `${number}` | 'everything'): void {
        const key = `${guildId}|${arId}`;
        this.#executionCounts ??= {};
        this.#executionCounts[key] = (this.#executionCounts[key] ?? 0) + 1;
    }

    public async refresh(): Promise<void> {
        const whitelist = await this.#cluster.database.vars.get('arwhitelist');
        this.#guilds.clear();
        for (const guildId of whitelist?.values ?? [])
            this.#guilds.add(guildId);
    }

    public async whitelist(guildId: string, channelId: string, requester: eris.User, reason: string, whitelisted = true): Promise<WhitelistResponse> {
        await this.refresh();
        const isChange = whitelisted !== this.#guilds.has(guildId);
        if (isChange) {
            if (!this.#cluster.util.isBotStaff(requester.id)) {
                const guild = this.#cluster.discord.guilds.get(guildId);
                if (guild === undefined)
                    throw new Error('Failed to find guild');
                const code = Buffer.from(JSON.stringify({ channel: channelId, guild: guildId })).toString('base64');
                const message = await this.#cluster.util.send(
                    this.#cluster.config.discord.channels.autoresponse,
                    new FormattableMessageContent({
                        content: templates.autoresponse.prompt({
                            user: requester,
                            channelId,
                            guild,
                            reason,
                            code
                        })
                    })
                );
                await Promise.all(Object.keys(emojiValues).map(emoji => message?.addReaction(emoji) ?? Promise.resolve()));
                return 'requested';
            }

            if (whitelisted) this.#guilds.add(guildId);
            else this.#guilds.delete(guildId);

            await this.#cluster.database.vars.set('arwhitelist', { values: [...this.#guilds] });
        }

        if (isChange) {
            await this.#cluster.util.send(channelId, new FormattableMessageContent({
                content: whitelisted
                    ? templates.autoresponse.whitelist.approved
                    : templates.autoresponse.whitelist.rejected
            })
            );
        }
        return whitelisted
            ? isChange ? 'approved' : 'alreadyApproved'
            : isChange ? 'rejected' : 'alreadyRejected';
    }

    public setDebug(guildId: string, id: number | 'everything', userId: string, channelId: string, messageId: string): void {
        this.#debugOutput[`${guildId}|${id}|${userId}`] = { channelId, messageId };
    }

    public async execute(msg: eris.KnownMessage, everything: boolean): Promise<void> {
        if (!guard.isGuildMessage(msg))
            return;

        if (!this.#guilds.has(msg.channel.guild.id))
            return;

        const promises = [];
        for await (const ar of this.#findAutoresponses(msg, everything))
            promises.push(this.#executeCore(msg, ar.id, ar.command, ar.args));

        await Promise.all(promises);
    }

    async #executeCore(msg: eris.Message<eris.KnownGuildTextableChannel>, id: `${number}` | 'everything', tag: GuildTriggerTag, args: string[]): Promise<void> {
        this.#logAutoresponses(msg.channel.guild.id, id);
        const isEverything = id === 'everything';
        const result = await this.#cluster.bbtag.execute(tag.content, {
            messageId: msg.id,
            channelId: msg.channel.id,
            guildId: msg.channel.guild.id,
            userId: msg.author.id,
            tagName: `_autoresponse_${id}`,
            input: args.length === 1 ? msg.content : humanize.smartSplit.inverse(args),
            flagDefinitions: [],
            silent: isEverything,
            isCC: true,
            canPing: true,
            source: isEverything ? 'everything autoresponse' : `autoresponse \`${id}\``,
            tagVars: false,
            limit: isEverything
                ? new EverythingAutoResponseLimit()
                : new GeneralAutoResponseLimit(),
            author: tag.author ?? undefined,
            authorizer: tag.authorizer ?? tag.author ?? msg.channel.guild.ownerID,
            cooldown: 0,
            prefix: undefined
        });

        const key = `${msg.channel.guild.id}|${id}|${msg.author.id}`;
        const debugCtx = this.#debugOutput[key];
        if (debugCtx === undefined)
            return;

        delete this.#debugOutput[key];
        await this.#cluster.util.send(msg.author, new FormattableMessageContent(result));
    }

    public async handleWhitelistApproval(message: eris.KnownMessage, emoji: eris.PartialEmoji, user: eris.User): Promise<void> {
        if (message.channel.id !== this.#cluster.config.discord.channels.autoresponse
            || !guard.hasProperty(emojiValues, emoji.name)
            || !this.#cluster.util.isBotStaff(user.id))
            return;

        const match = /```js\n(.+)\n```/.exec(message.content);
        if (match === null)
            return;

        const mapped = mapArData.safeParse(match[1]);
        if (!mapped.success)
            return;

        const whitelist = emojiValues[emoji.name];
        const reason = `${whitelist ? 'Approved' : 'Rejected'} by ${user.username}#${user.discriminator}`;

        const promises: Array<Promise<unknown>> = [];
        promises.push(this.whitelist(mapped.data.guild, mapped.data.channel, user, reason, whitelist));
        for (const m of await message.channel.getMessages()) {
            if (m.author.id === this.#cluster.discord.user.id && m.content.includes(match[0])) {
                promises.push(m.edit(`${emoji.name} ${m.content.replace(match[0], reason)}`));
                promises.push(m.removeReactions());
            }
        }
        await Promise.all(promises);
    }

    async * #findAutoresponses(msg: eris.Message<eris.KnownGuildTextableChannel>, everything: boolean): AsyncGenerator<{ command: GuildTriggerTag; id: `${number}` | 'everything'; args: string[]; }> {
        const ars = await this.#cluster.database.guilds.getAutoresponses(msg.channel.guild.id) ?? {};
        if (everything) {
            if (ars.everything !== undefined && ars.everything !== null)
                yield { command: ars.everything, id: 'everything', args: [msg.content] };
            return;
        }

        if (ars.filtered === undefined)
            return;

        for (const [id, ar] of Object.entries(ars.filtered)) {
            if (ar !== undefined && ar !== null) {
                const args = guard.matchMessageFilter(ar, msg);
                if (args !== undefined)
                    yield { command: ar, id: <`${number}`>id, args };
            }
        }
    }
}

const emojiValues = {
    '✅': true,
    '❌': false
};

const mapArData = z.base64()
    .transform(v => Buffer.from(v, 'base64').toString())
    .pipe(zodStringToJson)
    .pipe(z.strictObject({
        channel: z.string(),
        guild: z.string()
    }));
