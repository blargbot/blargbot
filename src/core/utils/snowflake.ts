import type { Snowflake } from '@blargbot/domain';
import { snowflake as util } from '@blargbot/util';

export { Snowflake };

const workerId = process.env.CLUSTER_ID !== undefined
    ? parseInt(process.env.CLUSTER_ID)
    : 31;

const factory = util.factory(Temporal.Instant.from('2015-01-01T00:00:00Z'), workerId);

const bounds = {
    '10^17': 10n ** 17n,
    '10^24': 10n ** 24n
};

function parse(value: string): Snowflake
function parse(value: string | undefined): Snowflake | undefined
function parse(value: string | undefined): Snowflake | undefined {
    if (value === undefined || test(value))
        return value;
    throw new Error(`${JSON.stringify(value)} is not a valid snowflake`);
}

function test(value: unknown): value is Snowflake {
    switch (typeof value) {
        case 'bigint':
            return value > bounds['10^17'] && value < bounds['10^24'];
        case 'string':
            return /^\d{17,23}$/.test(value);
        default:
            return false;
    }
}

function create(): Snowflake {
    return factory.create();
}

export const snowflake = {
    create,
    parse,
    test
};
