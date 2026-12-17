import type { AmqpConnection, AmqpConsumer, AmqpHandlerResult } from '@blargbot/amqp';
import type { DiscordGatewayChannel, DiscordGatewayOrchestrationChannel, DiscordInteractionFilter, DiscordMessageFilter, DiscordReactionFilter, GatewayDispatch, GatewayDispatchData, GatewayDispatchPartition, GatewayDispatchType, SetDiscordPresenceMessage } from '@blargbot/discord-gateway-common';
import { getDiscordGatewayChannel, getDiscordGatewayOrchestrationChannel } from '@blargbot/discord-gateway-common';

export type { GatewayDispatchType } from '@blargbot/discord-gateway-common';
export type { GatewayDispatchData, GatewayDispatch, SetDiscordPresenceMessage };

type Message = GatewayDispatch<'MESSAGE_CREATE'>['d'];
type Interaction = GatewayDispatch<'INTERACTION_CREATE'>['d'];
type Reaction = GatewayDispatch<'MESSAGE_REACTION_ADD'>['d'];

export class DiscordGatewayClient implements AsyncDisposable {
    readonly #gateway: DiscordGatewayChannel;
    readonly #orchestration: DiscordGatewayOrchestrationChannel;

    public constructor(amqp: AmqpConnection) {
        this.#gateway = getDiscordGatewayChannel(amqp);
        this.#orchestration = getDiscordGatewayOrchestrationChannel(amqp);
    }

    public async setPresence(presence: SetDiscordPresenceMessage): Promise<void> {
        await this.#orchestration.setPresence(presence);
    }

    public handle<Event extends GatewayDispatchType>(events: Event[], handler: (event: GatewayDispatch<Event>) => Awaitable<AmqpHandlerResult | void>): AmqpConsumer
    public handle(events: 'all', handler: (event: GatewayDispatch<GatewayDispatchType>) => Awaitable<AmqpHandlerResult | void>): AmqpConsumer
    public handle(events: GatewayDispatchType[] | 'all', handler: (event: never) => Awaitable<AmqpHandlerResult | void>): AmqpConsumer {
        return this.#gateway.dispatch.handle(events, handler as (event: GatewayDispatch) => Awaitable<AmqpHandlerResult | void>);
    }

    public partition<Event extends GatewayDispatchType>(name: string, events: Event[], partitionCount: number): GatewayDispatchPartition<GatewayDispatch<Event>>
    public partition(name: string, events: 'all', partitionCount: number): GatewayDispatchPartition<GatewayDispatch<GatewayDispatchType>>
    public partition(name: string, events: GatewayDispatchType[] | 'all', partitionCount: number): GatewayDispatchPartition<GatewayDispatch> {
        return this.#gateway.dispatchPartition(name, partitionCount, events);
    }

    public streamMessages(filters: DiscordMessageFilter[], handler: (message: Message) => Awaitable<AmqpHandlerResult | void>): AmqpConsumer {
        return this.#gateway.emitMessage.handle(filters, handler);
    }

    public streamReactions(filters: DiscordReactionFilter[], handler: (message: Reaction) => Awaitable<AmqpHandlerResult | void>): AmqpConsumer {
        return this.#gateway.emitReaction.handle(filters, handler);
    }

    public streamInteractions(filters: DiscordInteractionFilter[], handler: (message: Interaction) => Awaitable<AmqpHandlerResult | void>): AmqpConsumer {
        return this.#gateway.emitInteraction.handle(filters, handler);
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        await using _0 = this.#gateway;
        await using _1 = this.#orchestration;
    }
}
