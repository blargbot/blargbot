import { guard } from '@blargbot/core';
import type { DiscordTagSet, Snowflake } from '@blargbot/domain';
import type { APIEmbed } from 'discord-api-types/v9';

import type { Api } from '../Api.js';
import { BaseRoute } from '../BaseRoute.js';
import type { ApiResponse } from '../types.js';

export class DumpsRoute extends BaseRoute<['/dumps']> {
    readonly #api: Api;

    public constructor(api: Api) {
        super('/dumps');

        this.#api = api;

        this.addRoute('/:id', {
            get: ({ request }) => this.getDump(request.params.id)
        });
    }

    public async getDump(id: string): Promise<ApiResponse> {
        if (!/^\d+$/.test(id))
            return this.notFound();
        const dump = await this.#api.dumps.get(BigInt(id));
        if (dump === null)
            return this.notFound();

        const result: ExpandedDump = {
            channelid: dump.channelId.toString(),
            expiry: dump.expiry.total({ unit: 'milliseconds', relativeTo: Temporal.Now.zonedDateTimeISO() }),
            id: dump.id.toString(),
            content: dump.content,
            embeds: dump.embeds,
            parsedChannels: {},
            parsedRoles: {},
            parsedUsers: {}
        };

        const channel = await this.#api.util.getChannel(dump.channelId.toString());
        if (channel !== undefined && guard.isGuildChannel(channel)) {
            if (dump.content !== undefined)
                await this.#api.util.loadDiscordTagData(dump.content, channel.guild.id, result);
            for (const embed of (dump.embeds ?? []) as APIEmbed[]) {
                if (embed.title !== undefined)
                    await this.#api.util.loadDiscordTagData(embed.title, channel.guild.id, result);
                if (embed.description !== undefined)
                    await this.#api.util.loadDiscordTagData(embed.description, channel.guild.id, result);
                for (const field of embed.fields ?? []) {
                    await this.#api.util.loadDiscordTagData(field.name, channel.guild.id, result);
                    await this.#api.util.loadDiscordTagData(field.value, channel.guild.id, result);
                }
            }
        }

        return this.ok(result);
    }
}

interface ExpandedDump extends DiscordTagSet {
    readonly id: Snowflake & string;
    readonly content?: string;
    readonly embeds?: object[];
    readonly channelid: Snowflake & string;
    readonly expiry: number;
}
