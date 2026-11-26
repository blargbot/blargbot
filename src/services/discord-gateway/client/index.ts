import type { AmqpChannel } from '@blargbot/amqp';
import type { DiscordGatewayChannel, DiscordGatewayDispatch, GatewayDispatchMapping } from '@blargbot/discord-gateway-amqp';
import { getDiscordGatewayChannel } from '@blargbot/discord-gateway-amqp';

export type { GatewayDispatchMapping };

export class DiscordGatewayClient {
    readonly #channel: DiscordGatewayChannel;

    public constructor(channel: AmqpChannel) {
        this.#channel = getDiscordGatewayChannel(channel);
    }

    public async getCategory<Events extends keyof GatewayDispatchMapping>(kind: string, events: Events[], partitionCount: number): Promise<DiscordGatewayCategory<Events>> {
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
class DiscordGatewayCategory<Events extends keyof GatewayDispatchMapping> {
    readonly #channel: DiscordGatewayChannel;
    readonly #kind: string;
    readonly #partitionCount: number;

    public constructor(channel: DiscordGatewayChannel, kind: string, partitionCount: number) {
        this.#channel = channel;
        this.#kind = kind;
        this.#partitionCount = partitionCount;
    }

    public async subscribe(partitionId: number, handler: (message: TypedDiscordDispatch<Events>) => Awaitable<void>): Promise<AsyncDisposable> {
        const consumer = await this.#channel.subscribe(this.#kind, this.#partitionCount, partitionId, handler as (message: DiscordGatewayDispatch) => Awaitable<void>);
        return {
            [Symbol.asyncDispose]() {
                return consumer[Symbol.asyncDispose]();
            }
        };
    }
}

type Clean<T> = { [P in keyof T]: T[P] } & {};
type TypedDiscordDispatch<Event extends keyof GatewayDispatchMapping> = Clean<{
    [P in Event]: DiscordGatewayDispatch & {
        t: P;
        d: GatewayDispatchMapping[P];
    }
}[Event]>;
