import type { AmqpChannel } from '@blargbot/amqp';
import type { CreateMarkdownDumpRequest, DumpMarkdownChannel } from '@blargbot/markdown-dump-amqp';
import { getDumpMarkdownChannel } from '@blargbot/markdown-dump-amqp';

export class MarkdownDumper {
    readonly #channel: DumpMarkdownChannel;

    public constructor(channel: AmqpChannel) {
        this.#channel = getDumpMarkdownChannel(channel);
    }

    public async createMarkdownDump(request: CreateMarkdownDumpRequest): Promise<bigint> {
        const response = await this.#channel.create(request);
        return response.id;
    }
}
