import type { AmqpChannel } from '@blargbot/amqp';
import type { DiscordGatewayChannel, DiscordGatewayDispatch, GatewayDispatchMapping } from '@blargbot/discord-gateway-amqp';
import { getDiscordGatewayChannel } from '@blargbot/discord-gateway-amqp';

export class DiscordGateway {
    readonly #channel: DiscordGatewayChannel;

    public constructor(channel: AmqpChannel) {
        this.#channel = getDiscordGatewayChannel(channel);
    }

    public async getCategory(kind: string, events: Array<keyof GatewayDispatchMapping>, partitionCount: number): Promise<DiscordGatewayCategory> {
        const bindingPatterns = events.length === 0 ? ['#'] : events;

        await this.#channel.assertPartitions(kind, bindingPatterns, partitionCount);

        return new DiscordGatewayCategory(this.#channel, kind, partitionCount);
    }

    public async deleteCategory(kind: string, parititionCount: number): Promise<void> {
        try {
            await this.#channel.deletePartitions(kind, parititionCount);
        } catch {
            // NO-OP
        }
    }
}

export type { DiscordGatewayCategory };
class DiscordGatewayCategory {
    readonly #channel: DiscordGatewayChannel;
    readonly #kind: string;
    readonly #partitionCount: number;

    public constructor(channel: DiscordGatewayChannel, kind: string, partitionCount: number) {
        this.#channel = channel;
        this.#kind = kind;
        this.#partitionCount = partitionCount;
    }

    public async subscribe(partitionId: number, handler: (message: DiscordGatewayDispatch) => Awaitable<void>): Promise<AsyncDisposable> {
        const consumer = await this.#channel.subscribe(this.#kind, this.#partitionCount, partitionId, handler);
        return {
            [Symbol.asyncDispose]() {
                return consumer[Symbol.asyncDispose]();
            }
        };
    }
}
