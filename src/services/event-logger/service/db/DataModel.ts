import type { Attributes, InferAttributes, InferCreationAttributes, Sequelize } from 'sequelize';
import { DataTypes, Model } from 'sequelize';

export type User = Attributes<InstanceType<DataModel['User']>>;
export class DataModel extends toClass((sequelize: Sequelize, schema: string) => {
    class User extends Model<InferAttributes<User>, InferCreationAttributes<User>> {
        declare public readonly userId: bigint;
        declare public readonly guildId: bigint;
        declare public username: string;
        declare public discriminator: string;
        declare public globalName: string | null;
        declare public guildName: string | null;
        declare public globalAvatar: string | null;
        declare public guildAvatar: string | null;
        declare public timedOutUntil: Temporal.Instant | null;
        declare public roles: Set<bigint>;
        declare public deletedTimestamp: Temporal.Instant | null;
    }

    User.init({
        userId: {
            type: DataTypes.BIGINT,
            primaryKey: true,
            get() { return decodeBigint(this.getDataValue('userId')); },
            set(v: bigint) { this.setDataValue('userId', encodeBigint(v)); }
        },
        guildId: {
            type: DataTypes.BIGINT,
            primaryKey: true,
            get() { return decodeBigint(this.getDataValue('guildId')); },
            set(v: bigint) { this.setDataValue('guildId', encodeBigint(v)); }
        },
        username: {
            type: DataTypes.STRING(32),
            allowNull: false
        },
        discriminator: {
            type: DataTypes.STRING(4),
            allowNull: false
        },
        globalName: {
            type: DataTypes.STRING(32),
            allowNull: true
        },
        guildName: {
            type: DataTypes.STRING(32),
            allowNull: true
        },
        globalAvatar: {
            type: DataTypes.STRING(34),
            allowNull: true
        },
        guildAvatar: {
            type: DataTypes.STRING(34),
            allowNull: true
        },
        timedOutUntil: {
            type: DataTypes.DATE,
            allowNull: true,
            get() { return decodeInstant(this.getDataValue('timedOutUntil')); },
            set(v: Temporal.Instant) { this.setDataValue('timedOutUntil', encodeInstant(v)); }
        },
        roles: {
            type: DataTypes.ARRAY(DataTypes.BIGINT),
            allowNull: false,
            defaultValue: [],
            get() { return decodeSet(this.getDataValue('roles'), decodeBigint); },
            set(v: Set<bigint>) { this.setDataValue('roles', encodeSet(v, encodeBigint)); }
        },
        deletedTimestamp: {
            type: DataTypes.DATE,
            allowNull: true,
            get() { return decodeInstant(this.getDataValue('deletedTimestamp')); },
            set(v: Temporal.Instant) { this.setDataValue('deletedTimestamp', encodeInstant(v)); }
        }
    }, { sequelize, schema, timestamps: false, indexes: [{ fields: ['guildId'] }] });

    const q = (s: string): string => `"${s.replaceAll('"', '""')}"`;

    sequelize.addHook('beforeBulkSync', async () => {
        await sequelize.createSchema(q(schema), {});
    });

    return {
        sequelize,
        User
    };
}) {
}

export function decodeBigint<T>(value: T): T {
    return typeof value === 'string' ? BigInt.asUintN(64, BigInt(value)) as T : value;
}
export function encodeBigint<T>(value: T): T {
    return typeof value === 'bigint' ? BigInt.asIntN(64, value).toString() as T : value;
}
export function decodeInstant<T>(value: T): T {
    if (value instanceof Date)
        return Temporal.Instant.from(value.toISOString()) as T;
    if (typeof value === 'string')
        return Temporal.Instant.from(value) as T;
    return value;
}
export function encodeInstant<T>(value: T): T {
    return value instanceof Temporal.Instant ? new Date(value.epochMilliseconds) as T : value;
}

export function encodeSet<T>(value: Set<T>, encoder: (value: T) => T): Set<T> {
    return value.values().map(encoder).toArray() as unknown as Set<T>;
}

export function decodeSet<T>(value: Set<T>, decoder: (value: T) => T): Set<T> {
    return new Set(value.values().map(decoder));
}

export function toClass<Args extends readonly unknown[], Instance extends object | null>(fn: (...args: Args) => Instance): new (...args: Args) => Instance {
    return class {
        public constructor(...args: Args) {
            return fn(...args) as never;
        }
    } as new (...args: Args) => Instance;
}
