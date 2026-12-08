import type { Amqp, PipelinePartitions } from '@blargbot/amqp';
import type { DiscordChangeEvent, DiscordChangeEventChannel } from '@blargbot/discord-change-detector-amqp';
import { getDiscordChangeEventChannel } from '@blargbot/discord-change-detector-amqp';

export class DiscordChangeEventClient implements AsyncDisposable {
    readonly #channel: DiscordChangeEventChannel;

    public constructor(amqp: Amqp) {
        this.#channel = getDiscordChangeEventChannel(amqp);
    }

    public partition<Events extends DiscordChangeEvent['event']>(name: string, events: Events[], partitionCount: number): PipelinePartitions<Extract<DiscordChangeEvent, { type: Events; }>>
    public partition(name: string, events: undefined | Array<DiscordChangeEvent['event']>, partitionCount: number): PipelinePartitions<DiscordChangeEvent>
    public partition(name: string, events: Array<DiscordChangeEvent['event']> | undefined, partitionCount: number): PipelinePartitions<DiscordChangeEvent> {
        return this.#channel.publish.getPartitions(name, partitionCount, events);
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        await using _0 = this.#channel;
    }
}
