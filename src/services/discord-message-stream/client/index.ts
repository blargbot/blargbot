import type { Amqp } from '@blargbot/amqp';
import type { DiscordMessageStreamChannel, StreamMessagesItem, StreamMessagesRequest } from '@blargbot/discord-message-stream-amqp';
import { getDiscordMessageStreamChannel } from '@blargbot/discord-message-stream-amqp';

export class DiscordMessageStream {
    readonly #channel: DiscordMessageStreamChannel;

    public constructor(amqp: Amqp) {
        this.#channel = getDiscordMessageStreamChannel(amqp);
    }

    public async* stream(
        request: StreamMessagesRequest & {
            signal?: AbortSignal;
        }
    ): AsyncGenerator<StreamMessagesItem> {
        const { signal, ...payload } = request;
        yield* this.#channel.stream(payload, { signal });
    }
}
