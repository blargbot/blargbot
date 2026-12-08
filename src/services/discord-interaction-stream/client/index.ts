import type { Amqp } from '@blargbot/amqp';
import type { DiscordInteractionStreamChannel, StreamInteractionsItem, StreamInteractionsRequest } from '@blargbot/discord-interaction-stream-amqp';
import { getDiscordInteractionStreamChannel } from '@blargbot/discord-interaction-stream-amqp';

export class DiscordInteractionStream {
    readonly #channel: DiscordInteractionStreamChannel;

    public constructor(amqp: Amqp) {
        this.#channel = getDiscordInteractionStreamChannel(amqp);
    }

    public async* stream(
        request: StreamInteractionsRequest & {
            signal?: AbortSignal;
        }
    ): AsyncGenerator<StreamInteractionsItem> {
        const { signal, ...payload } = request;
        yield* this.#channel.stream(payload, { signal });
    }
}
