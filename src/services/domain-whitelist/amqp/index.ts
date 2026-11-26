import type { AmqpChannel, SendOptions } from '@blargbot/amqp';
import { amqpChannelHelper, EmptyMessage, inferReturnType } from '@blargbot/amqp';

import { EditDomainWhitelistNotification, SyncDomainWhitelistNotification } from './types.js';

export type * from './types.js';

export const getDomainWhitelistChannel = inferReturnType((channel: AmqpChannel) => {
    const edit = amqpChannelHelper.onQueue(channel, 'domain-whitelist-edit')
        .defineNotification({
            handle: 'handleEdit',
            send: 'send',
            encoder: EditDomainWhitelistNotification
        });

    const sync = amqpChannelHelper.onExchange(channel, 'domain-whitelist-sync', 'fanout')
        .defineNotification({
            handle: 'watch',
            send: 'sync',
            bindPattern: '',
            routingKey: '',
            encoder: SyncDomainWhitelistNotification
        });

    const get = amqpChannelHelper.onQueue(channel, 'domain-whitelist-get')
        .defineRequest({
            handle: 'handleGet',
            send: 'get',
            requestEncoder: EmptyMessage,
            responseEncoder: SyncDomainWhitelistNotification
        });

    async function editCore(type: 'ALLOW' | 'DENY', domains: string[], options?: SendOptions): Promise<void> {
        if (domains.length === 0)
            return;

        await edit.send({ type, domains }, options);
    }

    return {
        allow: editCore.bind(null, 'ALLOW'),
        deny: editCore.bind(null, 'DENY'),
        handleEdit: edit.handleEdit,
        ...sync,
        ...get
    };
});
export interface DomainWhitelistChannel extends ReturnType<typeof getDomainWhitelistChannel> { };
