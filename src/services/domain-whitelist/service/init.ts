import type { BotVariableStore } from '@blargbot/domain';
import type { DomainWhitelistChannel, SyncDomainWhitelistNotification } from '@blargbot/domain-whitelist-amqp';

export interface Options {
    readonly whitelist: DomainWhitelistChannel;
    readonly database: BotVariableStore;
}

export async function init(options: Options): Promise<AsyncDisposable> {
    const { whitelist, database } = options;

    async function get(): Promise<SyncDomainWhitelistNotification> {
        const { version = 0, values = {} } = await database.get('whitelistedDomains') ?? {};
        return { version, domains: Object.entries(values).filter(x => x[1] === true).map(x => x[0]) };
    }

    const getConsumer = await whitelist.handleGet(get);
    const editConsumer = await whitelist.handleEdit(async message => {
        const current = await get();
        const changed = new Set(message.domains);
        let updated = new Set(current.domains);
        switch (message.type) {
            case 'ALLOW':
                updated = updated.union<string>(changed);
                break;
            case 'DENY':
                updated = updated.difference(changed);
                break;
        }
        await database.set('whitelistedDomains', {
            version: ++current.version,
            values: Object.fromEntries(updated.values().map(v => [v, true]))
        });
        await whitelist.sync({
            version: current.version,
            domains: updated.values().toArray()
        });
    });

    return {
        async [Symbol.asyncDispose]() {
            await using _0 = getConsumer;
            await using _1 = editConsumer;
        }
    };
}
