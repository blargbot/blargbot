import type { AmqpChannel } from '@blargbot/amqp';
import { amqpChannelHelper, inferReturnType } from '@blargbot/amqp';

import { CreateMarkdownDumpRequest, CreateMarkdownDumpResponse } from './types.js';

export type * from './types.js';

export const getDumpMarkdownChannel = inferReturnType((channel: AmqpChannel) => {
    return amqpChannelHelper.onQueue(channel, 'dump-markdown')
        .defineRequest({
            handle: 'handleCreate',
            send: 'create',
            requestEncoder: CreateMarkdownDumpRequest,
            responseEncoder: CreateMarkdownDumpResponse
        });
});
export interface DumpMarkdownChannel extends ReturnType<typeof getDumpMarkdownChannel> { };
