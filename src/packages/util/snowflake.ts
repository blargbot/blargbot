let nextIndex = 0n;
export interface SnowflakeParts {
    timestamp: Temporal.Instant;
    workerId: number;
    processId: number;
    index: number;
}

export const snowflake = Object.freeze({
    factory(epoch: Temporal.Instant, workerId = 0, processId = 0) {
        return Object.freeze({
            create(timestamp = Temporal.Now.instant()) {
                return snowflake.create(epoch, workerId, processId, timestamp);
            },
            deconstruct(value: bigint): SnowflakeParts {
                return snowflake.deconstruct(value, epoch);
            },
            from(parts: SnowflakeParts) {
                return snowflake.from(parts, epoch);
            }
        });
    },
    from(parts: SnowflakeParts, epoch: Temporal.Instant) {
        return snowflake.create(epoch, parts.workerId, parts.processId, parts.timestamp) & ~0xFFFn
            | BigInt(parts.index) & 0xFFFn;
    },
    create(epoch: Temporal.Instant, workerId = 0, processId = 0, timestamp = Temporal.Now.instant()): bigint {
        if (workerId < 0 || workerId > 31 || !Number.isInteger(workerId)) throw new RangeError('workerId must be an integer in the range 0-31');
        if (processId < 0 || processId > 31 || !Number.isInteger(processId)) throw new RangeError('processId must be an integer in the range 0-31');

        const msDuration = BigInt(timestamp.epochMilliseconds - epoch.epochMilliseconds);
        if (msDuration < 0n)
            throw new Error('timestamp must not be before the epoch.');
        const index = nextIndex;
        nextIndex++;
        nextIndex &= 0xFFFn;

        return msDuration << 22n
            | BigInt(workerId) << 17n
            | BigInt(processId) << 12n
            | index;
    },
    deconstruct(snowflake: bigint, epoch: Temporal.Instant): SnowflakeParts {
        return {
            timestamp: Temporal.Instant.fromEpochMilliseconds(epoch.epochMilliseconds + Number(snowflake >> 22n)),
            workerId: Number(snowflake >> 17n & 0x1Fn),
            processId: Number(snowflake >> 12n & 0x1Fn),
            index: Number(snowflake & 0xFFFn)
        };
    }
});
