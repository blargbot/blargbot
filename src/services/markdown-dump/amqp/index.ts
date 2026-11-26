import type { AmqpChannel } from '@blargbot/amqp';
import { amqpChannelHelper, inferReturnType } from '@blargbot/amqp';

import { CreateMarkdownDumpRequest, CreateMarkdownDumpResponse, GetDumpMarkdownRequest, GetDumpMarkdownResponse } from './types.js';

export type * from './types.js';

export const getDumpMarkdownChannel = inferReturnType((channel: AmqpChannel) => {
    return amqpChannelHelper.merge(
        amqpChannelHelper.onQueue(channel, 'dump-markdown-create')
            .defineRequest({
                handle: 'handleCreate',
                send: 'create',
                requestEncoder: CreateMarkdownDumpRequest,
                responseEncoder: CreateMarkdownDumpResponse
            }),
        amqpChannelHelper.onQueue(channel, 'dump-markdown-get')
            .defineRequest({
                handle: 'handleGet',
                send: 'get',
                requestEncoder: GetDumpMarkdownRequest,
                responseEncoder: GetDumpMarkdownResponse
            })
    );
});
export interface DumpMarkdownChannel extends ReturnType<typeof getDumpMarkdownChannel> { };
