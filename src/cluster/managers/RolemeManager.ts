import type { Cluster } from '@blargbot/cluster';
import { FormattableMessageContent, guard } from '@blargbot/core';
import type { GuildRolemeEntry } from '@blargbot/domain';
import type eris from 'eris';

import { CustomCommandLimit } from '../bbtagLimits/CustomCommandLimit.js';
import { templates } from '../text.js';
import type { ExecutionResult } from './BBTagManager.js';

export class RolemeManager {
    readonly #cluster: Cluster;

    public constructor(
        cluster: Cluster
    ) {
        this.#cluster = cluster;
    }

    public async execute(message: eris.KnownMessage): Promise<void> {
        if (!guard.isGuildMessage(message) || !guard.hasValue(message.member))
            return;

        const rolemes = await this.#cluster.database.guilds.getRolemes(message.channel.guild.id);
        for (const [id, roleme] of Object.entries(rolemes ?? {})) {
            if (roleme === undefined)
                continue;
            if (roleme.channels.length > 0 && !roleme.channels.includes(message.channel.id))
                continue;
            if (message.content !== roleme.message && (roleme.casesensitive || message.content.toLowerCase() !== roleme.message.toLowerCase()))
                continue;

            const roleList = new Set(message.member.roles);
            roleme.add.forEach(r => roleList.add(r));
            roleme.remove.forEach(r => roleList.delete(r));

            try {
                const newRoleList = [...roleList];
                await message.member.edit({ roles: newRoleList });
                message.member.roles = newRoleList;
                await this.invokeMessage(id, message, roleme);

            } catch {
                await this.#cluster.util.reply(message, new FormattableMessageContent({ content: templates.roleme.failed }));
            }
        }
    }

    public async invokeMessage(id: string, trigger: eris.Message<eris.KnownGuildTextableChannel>, roleme: GuildRolemeEntry): Promise<ExecutionResult> {
        const tag = roleme.output ?? {
            content: 'Your roles have been edited!',
            author: ''
        };

        return await this.#cluster.bbtag.execute(tag.content, {
            messageId: trigger.id,
            channelId: trigger.channel.id,
            guildId: trigger.channel.guild.id,
            userId: trigger.author.id,
            tagName: 'roleme',
            input: '',
            flagDefinitions: [],
            silent: false,
            isCC: true,
            canPing: true,
            source: `roleme \`${id}\``,
            tagVars: false,
            limit: new CustomCommandLimit(trigger.channel.guild.memberCount),
            author: tag.author ?? undefined,
            authorizer: tag.authorizer ?? tag.author ?? trigger.channel.guild.ownerID,
            cooldown: 0,
            prefix: undefined
        });
    }
}
