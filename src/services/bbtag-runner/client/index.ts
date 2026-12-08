import type { Amqp } from '@blargbot/amqp';
import type { BBTagChannel, ExecuteBBTagRequest } from '@blargbot/bbtag-runner-amqp';
import { getBBTagChannel } from '@blargbot/bbtag-runner-amqp';

export type { ExecuteBBTagRequest };

export interface BBTagClient {
    execute(options: ExecuteBBTagRequest): Promise<void>;
}

// eslint-disable-next-line @typescript-eslint/naming-convention, no-useless-assignment
export const BBTagClient = class implements BBTagClient {
    readonly #channel: BBTagChannel;
    public constructor(amqp: Amqp) {
        this.#channel = getBBTagChannel(amqp);
    }

    public async execute(options: ExecuteBBTagRequest): Promise<void> {
        await this.#channel.execute(options);
    }
};
