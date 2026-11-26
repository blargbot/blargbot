import type { AmqpChannel } from '@blargbot/amqp';
import type { CreateMarkdownDumpRequest, DumpEntry, DumpMarkdownChannel } from '@blargbot/markdown-dump-amqp';
import { getDumpMarkdownChannel } from '@blargbot/markdown-dump-amqp';

export interface MarkdownDumpClient {
    createMarkdownDump(request: CreateMarkdownDumpRequest): Promise<bigint>;
    get(id: bigint): Promise<DumpEntry | null>;
}

// eslint-disable-next-line @typescript-eslint/naming-convention, no-useless-assignment
export const MarkdownDumpClient = class implements MarkdownDumpClient {
    readonly #channel: DumpMarkdownChannel;

    public constructor(channel: AmqpChannel) {
        this.#channel = getDumpMarkdownChannel(channel);
    }

    public async createMarkdownDump(request: CreateMarkdownDumpRequest): Promise<bigint> {
        const response = await this.#channel.create(request);
        return response.id;
    }

    public async get(id: bigint): Promise<DumpEntry | null> {
        return await this.#channel.get({ id });
    }
};
