import type { Attributes, ForeignKey, InferAttributes, InferCreationAttributes, Sequelize } from 'sequelize';
import { DataTypes, Model } from 'sequelize';

export type User = Attributes<InstanceType<DataModel['User']>>;
export type GuildMember = Attributes<InstanceType<DataModel['GuildMember']>>;
export class DataModel extends toClass((sequelize: Sequelize, schema: string) => {
    class User extends Model<InferAttributes<User>, InferCreationAttributes<User>> {
        declare public readonly id: bigint;
        declare public username: string;
        declare public discriminator: string;
        declare public displayName: string | null;
        declare public avatarHash: string | null;
    }
    class GuildMember extends Model<InferAttributes<GuildMember>, InferCreationAttributes<GuildMember>> {
        declare public readonly userId: ForeignKey<User['id']>;
        declare public readonly guildId: bigint;
        declare public nickName: string | null;
        declare public avatarHash: string | null;
        declare public timedOutUntil: Temporal.Instant | null;
        declare public roles: Set<bigint>;
    }

    User.init({
        id: {
            type: DataTypes.BIGINT,
            primaryKey: true,
            get() { return reviveBigint(this.getDataValue('id')); },
            set(v) { this.setDataValue('id', encodeBigint(v as bigint)); }
        },
        username: {
            type: DataTypes.STRING(32),
            allowNull: false
        },
        discriminator: {
            type: DataTypes.STRING(4),
            allowNull: false
        },
        displayName: {
            type: DataTypes.STRING(32),
            allowNull: true
        },
        avatarHash: {
            type: DataTypes.STRING(34),
            allowNull: true
        }
    }, { sequelize, schema, timestamps: false });
    GuildMember.init({
        userId: {
            type: DataTypes.BIGINT,
            primaryKey: true,
            references: {
                model: User,
                key: 'id'
            },
            get() { return reviveBigint(this.getDataValue('userId')); },
            set(v) { this.setDataValue('userId', encodeBigint(v as bigint)); },
            onDelete: 'CASCADE'
        },
        guildId: {
            type: DataTypes.BIGINT,
            primaryKey: true,
            get() { return reviveBigint(this.getDataValue('guildId')); },
            set(v) { this.setDataValue('guildId', encodeBigint(v as bigint)); }
        },
        nickName: {
            type: DataTypes.STRING(32),
            allowNull: true
        },
        avatarHash: {
            type: DataTypes.STRING(34),
            allowNull: true
        },
        timedOutUntil: {
            type: DataTypes.DATE,
            allowNull: true,
            get() { return reviveInstant(this.getDataValue('timedOutUntil')); },
            set(v) { this.setDataValue('timedOutUntil', encodeInstant(v as Temporal.Instant)); }
        },
        roles: {
            type: DataTypes.ARRAY(DataTypes.BIGINT),
            allowNull: false,
            defaultValue: [],
            get() { return decodeSet(this.getDataValue('roles'), reviveBigint); },
            set(v) { this.setDataValue('roles', encodeSet(v as Set<bigint>, encodeBigint)); }
        }
    }, { sequelize, schema, timestamps: false, indexes: [{ fields: ['guildId'] }] });

    const q = (s: string): string => `"${s.replaceAll('"', '""')}"`;

    sequelize.addHook('beforeBulkSync', async () => {
        await sequelize.createSchema(q(schema), {});
    });

    return {
        sequelize,
        User,
        GuildMember
    };
}) {
}

export function reviveBigint<T>(value: T): T {
    return typeof value === 'string' ? BigInt.asUintN(64, BigInt(value)) as T : value;
}
export function encodeBigint<T>(value: T): T {
    return typeof value === 'bigint' ? BigInt.asIntN(64, value).toString() as T : value;
}
export function reviveInstant<T>(value: T): T {
    if (value instanceof Date)
        return Temporal.Instant.from(value.toISOString()) as T;
    if (typeof value === 'string')
        return Temporal.Instant.from(value) as T;
    return value;
}
export function encodeInstant<T>(value: T): T {
    return value instanceof Temporal.Instant ? new Date(value.epochMilliseconds) as T : value;
}

export function toClass<Args extends readonly unknown[], Instance extends object | null>(fn: (...args: Args) => Instance): new (...args: Args) => Instance {
    return class {
        public constructor(...args: Args) {
            return fn(...args) as never;
        }
    } as new (...args: Args) => Instance;
}

export function encodeSet<T>(value: Set<T>, encoder: (value: T) => T): Set<T> {
    return value.values().map(encoder).toArray() as unknown as Set<T>;
}

export function decodeSet<T>(value: Set<T>, decoder: (value: T) => T): Set<T> {
    return new Set(value.values().map(decoder));
}
