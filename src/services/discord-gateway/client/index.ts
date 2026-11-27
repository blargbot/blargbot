import type { AmqpChannel } from '@blargbot/amqp';
import type { DiscordGatewayChannel, GatewayDispatch, GatewayDispatchData } from '@blargbot/discord-gateway-amqp';
import { getDiscordGatewayChannel } from '@blargbot/discord-gateway-amqp';

export type { GatewayDispatchData as GatewayDispatchMapping };

export class DiscordGatewayClient {
    readonly #channel: DiscordGatewayChannel;

    public constructor(channel: AmqpChannel) {
        this.#channel = getDiscordGatewayChannel(channel);
    }

    public async getCategory<Events extends keyof GatewayDispatchData>(name: string, events: Events[], partitionCount: number): Promise<DiscordGatewayCategory<Events>> {
        const bindingPatterns = events.length === 0 ? ['#'] : events;

        await this.#channel.assertPartitions(name, bindingPatterns, partitionCount);

        return new DiscordGatewayCategory(this.#channel, name, partitionCount);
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
class DiscordGatewayCategory<Events extends keyof GatewayDispatchData> {
    readonly #channel: DiscordGatewayChannel;
    readonly #name: string;
    readonly #partitionCount: number;

    public constructor(channel: DiscordGatewayChannel, name: string, partitionCount: number) {
        this.#channel = channel;
        this.#name = name;
        this.#partitionCount = partitionCount;
    }

    public async subscribe(partitionId: number, handler: (message: GatewayDispatch<Events>) => Awaitable<void>): Promise<AsyncDisposable> {
        const consumer = await this.#channel.subscribe(this.#name, this.#partitionCount, partitionId, handler as (message: GatewayDispatch) => Awaitable<void>);
        return {
            [Symbol.asyncDispose]() {
                return consumer[Symbol.asyncDispose]();
            }
        };
    }
}
