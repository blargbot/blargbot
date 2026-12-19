import type { Cluster } from '@blargbot/cluster';
import { guard } from '@blargbot/cluster';
import { DiscordEventService } from '@blargbot/core';
import type * as eris from 'eris';

export class DiscordUserUpdateHandler extends DiscordEventService<'userUpdate'> {
    public constructor(protected readonly cluster: Cluster) {
        super(cluster.discord, 'userUpdate', cluster.logger, (user) => this.execute(user));
    }

    public async execute(user: eris.User | undefined | null): Promise<void> {
        if (!guard.hasValue(user) || user.id === this.cluster.discord.user.id)
            return;

        const promises: Array<Promise<unknown>> = [this.#updateDb(user)];
        await Promise.all(promises);
    }

    async #updateDb(user: eris.User): Promise<void> {
        try {
            await this.cluster.database.users.upsert(user);
        } catch (ex: unknown) {
            this.cluster.logger.error('Error while updating the db for a user', ex);
        }
    }
}
