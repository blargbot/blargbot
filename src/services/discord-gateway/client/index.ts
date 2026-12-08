import type { Amqp, PipelinePartitions } from '@blargbot/amqp';
import type { DiscordGatewayChannel, DiscordGatewayOrchestrationChannel, GatewayDispatch, GatewayDispatchData, SetDiscordPresenceMessage } from '@blargbot/discord-gateway-amqp';
import { getDiscordGatewayChannel, getDiscordGatewayOrchestrationChannel } from '@blargbot/discord-gateway-amqp';

export type { GatewayDispatchType } from '@blargbot/discord-gateway-amqp';
export type { GatewayDispatchData, GatewayDispatch, SetDiscordPresenceMessage };

export class DiscordGatewayClient implements AsyncDisposable {
    readonly #gateway: DiscordGatewayChannel;
    readonly #orchestration: DiscordGatewayOrchestrationChannel;

    public constructor(amqp: Amqp) {
        this.#gateway = getDiscordGatewayChannel(amqp);
        this.#orchestration = getDiscordGatewayOrchestrationChannel(amqp);
    }

    public async setPresence(presence: SetDiscordPresenceMessage): Promise<void> {
        await this.#orchestration.setPresence(presence);
    }

    public partition<Events extends keyof GatewayDispatchData>(name: string, events: Events[], partitionCount: number): PipelinePartitions<GatewayDispatch<Events>>
    public partition(name: string, events: undefined, partitionCount: number): PipelinePartitions<GatewayDispatch<keyof GatewayDispatchData>>
    public partition(name: string, events: Array<keyof GatewayDispatchData> | undefined, partitionCount: number): PipelinePartitions<GatewayDispatch> {
        return this.#gateway.dispatch.getPartitions(name, partitionCount, events);
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        await using _0 = this.#gateway;
        await using _1 = this.#orchestration;
    }
}
