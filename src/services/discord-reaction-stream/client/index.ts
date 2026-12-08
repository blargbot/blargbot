import type { Amqp } from '@blargbot/amqp';
import type { DiscordReactionStreamChannel, StreamReactionsItem, StreamReactionsRequest } from '@blargbot/discord-reaction-stream-amqp';
import { getDiscordReactionStreamChannel } from '@blargbot/discord-reaction-stream-amqp';

export class DiscordReactionStream {
    readonly #channel: DiscordReactionStreamChannel;

    public constructor(amqp: Amqp) {
        this.#channel = getDiscordReactionStreamChannel(amqp);
    }

    public async* stream(
        request: StreamReactionsRequest & {
            signal?: AbortSignal;
        }
    ): AsyncGenerator<StreamReactionsItem> {
        const { signal, ...payload } = request;
        yield* this.#channel.stream(payload, { signal });
    }
}
