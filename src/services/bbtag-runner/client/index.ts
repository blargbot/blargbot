import type { AmqpConnection } from '@blargbot/amqp';
import type { BBTagChannel, ExecuteBBTagRequest } from '@blargbot/bbtag-runner-common';
import { getBBTagChannel } from '@blargbot/bbtag-runner-common';

export type { ExecuteBBTagRequest };

export interface BBTagClient {
    execute(options: ExecuteBBTagRequest): Promise<void>;
}

// eslint-disable-next-line @typescript-eslint/naming-convention, no-useless-assignment
export const BBTagClient = class implements BBTagClient {
    readonly #channel: BBTagChannel;
    public constructor(amqp: AmqpConnection) {
        this.#channel = getBBTagChannel(amqp);
    }

    public async execute(options: ExecuteBBTagRequest): Promise<void> {
        await this.#channel.execute(options);
    }
};
