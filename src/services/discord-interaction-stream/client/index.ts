import type { AmqpChannel } from '@blargbot/amqp';
import type { DiscordInteractionStreamChannel, StreamInteractionsItem, StreamInteractionsRequest } from '@blargbot/discord-interaction-stream-amqp';
import { getDiscordInteractionStreamChannel } from '@blargbot/discord-interaction-stream-amqp';

export class DiscordInteractionStream {
    readonly #channel: DiscordInteractionStreamChannel;

    public constructor(channel: AmqpChannel) {
        this.#channel = getDiscordInteractionStreamChannel(channel);
    }

    public async* stream(
        request: StreamInteractionsRequest & {
            signal?: AbortSignal;
        }
    ): AsyncGenerator<StreamInteractionsItem> {
        const { signal, ...payload } = request;
        yield* this.#channel.streamRequests(payload, { signal });
    }
}
