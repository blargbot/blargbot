import type { Cluster } from '@blargbot/cluster';
import { guard } from '@blargbot/cluster';
import { DiscordEventService } from '@blargbot/core';
import type * as eris from 'eris';
import moment from 'moment-timezone';

export class DiscordMemberUpdateHandler extends DiscordEventService<'guildMemberUpdate'> {
    public constructor(protected readonly cluster: Cluster) {
        super(cluster.discord, 'guildMemberUpdate', cluster.logger, (_, member, oldMember) => this.execute(member, oldMember));
    }

    public async execute(member: eris.Member, oldMember: eris.OldMember | null): Promise<void> {
        if (member.id === this.cluster.discord.user.id)
            return;

        const promises: Array<Promise<unknown>> = [this.cluster.database.users.upsert(member.user)];
        if (!guard.hasValue(oldMember)) {
            await Promise.all(promises);
            return;
        }

        if ((member.communicationDisabledUntil ?? null) !== (oldMember.communicationDisabledUntil ?? null)) {
            if (typeof member.communicationDisabledUntil === 'number') {
                const now = moment();
                const memberTimeoutEndDate = moment(member.communicationDisabledUntil);
                const duration = moment.duration(memberTimeoutEndDate.diff(now));

                promises.push(this.cluster.moderation.timeouts.userTimedOut(member.guild, member.user, duration));
            } else {
                promises.push(this.cluster.moderation.timeouts.userTimeoutCleared(member.guild, member.user));
            }
        }

        await Promise.all(promises);
    }
}
