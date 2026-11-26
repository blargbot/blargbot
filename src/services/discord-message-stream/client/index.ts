import type { AmqpChannel } from '@blargbot/amqp';
import type { DiscordMessageStreamChannel, StreamMessagesItem, StreamMessagesRequest } from '@blargbot/discord-message-stream-amqp';
import { getDiscordMessageStreamChannel } from '@blargbot/discord-message-stream-amqp';

export class DiscordMessageStream {
    readonly #channel: DiscordMessageStreamChannel;

    public constructor(channel: AmqpChannel) {
        this.#channel = getDiscordMessageStreamChannel(channel);
    }

    public async* stream(
        request: StreamMessagesRequest & {
            signal?: AbortSignal;
        }
    ): AsyncGenerator<StreamMessagesItem> {
        const { signal, ...payload } = request;
        yield* this.#channel.streamRequests(payload, { signal });
    }
}
