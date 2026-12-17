import type { Attributes, CreationOptional, ForeignKey, InferAttributes, InferCreationAttributes, ModelStatic, Sequelize } from 'sequelize';
import { DataTypes, Model } from 'sequelize';

export type User = InstanceType<DataModel['User']>;
export type Guild = InstanceType<DataModel['Guild']>;
export type Role = InstanceType<DataModel['Role']>;
export type GuildMember = InstanceType<DataModel['GuildMember']>;
export type GuildMemberRole = InstanceType<DataModel['GuildMemberRole']>;
export class DataModel extends toClass((sequelize: Sequelize, schema: string) => {
    class User extends Model<InferAttributes<User>, InferCreationAttributes<User>> {
        declare public readonly id: bigint;
        declare public username: string;
        declare public displayName: string | null;
        declare public avatar: string;
        declare public bot: CreationOptional<boolean>;
    }
    class Guild extends Model<InferAttributes<Guild>, InferCreationAttributes<Guild>> {
        declare public readonly id: bigint;
        declare public name: string | null;
    }
    class Role extends Model<InferAttributes<Role>, InferCreationAttributes<Role>> {
        declare public readonly id: bigint;
        declare public readonly guildId: ForeignKey<Guild['id']>;
        declare public name: CreationOptional<string | null>;
    }
    class GuildMember extends Model<InferAttributes<GuildMember>, InferCreationAttributes<GuildMember>> {
        declare public readonly userId: ForeignKey<User['id']>;
        declare public readonly guildId: ForeignKey<Guild['id']>;
        declare public displayName: CreationOptional<string | null>;
        declare public effectiveDisplayName: string;
        declare public avatar: CreationOptional<string | null>;
        declare public effectiveAvatar: string;
        declare public timedOutUntil: CreationOptional<Temporal.Instant | null>;
    }
    class GuildMemberRole extends Model<InferAttributes<GuildMemberRole>, InferCreationAttributes<GuildMemberRole>> {
        declare public readonly id: CreationOptional<number>;
        declare public readonly userId: ForeignKey<User['id']>;
        declare public readonly guildId: ForeignKey<Guild['id']>;
        declare public readonly roleId: ForeignKey<Role['id']>;
    }

    User.init({
        id: {
            type: DataTypes.BIGINT,
            primaryKey: true,
            get() { return reviveBigint(this.getDataValue('id')); },
            set(v) { this.setDataValue('id', encodeBigint(v as bigint)); }
        },
        username: {
            type: DataTypes.STRING,
            allowNull: false
        },
        displayName: {
            type: DataTypes.STRING,
            allowNull: true
        },
        avatar: {
            type: DataTypes.STRING,
            allowNull: true
        },
        bot: {
            type: DataTypes.BOOLEAN,
            allowNull: false,
            defaultValue: false
        }
    }, { sequelize, schema, timestamps: false });
    Guild.init({
        id: {
            type: DataTypes.BIGINT,
            primaryKey: true,
            get() { return reviveBigint(this.getDataValue('id')); },
            set(v) { this.setDataValue('id', encodeBigint(v as bigint)); }
        },
        name: {
            type: DataTypes.STRING,
            allowNull: true,
            defaultValue: null
        }
    }, { sequelize, schema, timestamps: false });
    Role.init({
        id: {
            type: DataTypes.BIGINT,
            primaryKey: true,
            get() { return reviveBigint(this.getDataValue('id')); },
            set(v) { this.setDataValue('id', encodeBigint(v as bigint)); }
        },
        guildId: {
            type: DataTypes.BIGINT,
            primaryKey: true,
            references: {
                model: Guild,
                key: 'id'
            },
            get() { return reviveBigint(this.getDataValue('guildId')); },
            set(v) { this.setDataValue('guildId', encodeBigint(v as bigint)); },
            onDelete: 'CASCADE'
        },
        name: {
            type: DataTypes.STRING,
            allowNull: true
        }
    }, { sequelize, schema, timestamps: false, indexes: [{ fields: ['guildId'] }] });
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
            references: {
                model: Guild,
                key: 'id'
            },
            get() { return reviveBigint(this.getDataValue('guildId')); },
            set(v) { this.setDataValue('guildId', encodeBigint(v as bigint)); },
            onDelete: 'CASCADE'
        },
        displayName: {
            type: DataTypes.STRING,
            allowNull: true
        },
        effectiveDisplayName: {
            type: DataTypes.STRING,
            allowNull: false
        },
        avatar: {
            type: DataTypes.STRING,
            allowNull: true
        },
        effectiveAvatar: {
            type: DataTypes.STRING,
            allowNull: true
        },
        timedOutUntil: {
            type: DataTypes.DATE,
            allowNull: true,
            get() { return reviveInstant(this.getDataValue('timedOutUntil')); },
            set(v) { this.setDataValue('timedOutUntil', encodeInstant(v as Temporal.Instant)); }
        }
    }, { sequelize, schema, timestamps: false, indexes: [{ fields: ['guildId'] }] });
    GuildMemberRole.init({
        id: {
            type: DataTypes.INTEGER,
            autoIncrement: true,
            primaryKey: true
        },
        userId: {
            type: DataTypes.BIGINT,
            get() { return reviveBigint(this.getDataValue('userId')); },
            set(v) { this.setDataValue('userId', encodeBigint(v as bigint)); }
        },
        guildId: {
            type: DataTypes.BIGINT,
            get() { return reviveBigint(this.getDataValue('guildId')); },
            set(v) { this.setDataValue('guildId', encodeBigint(v as bigint)); }
        },
        roleId: {
            type: DataTypes.BIGINT,
            get() { return reviveBigint(this.getDataValue('roleId')); },
            set(v) { this.setDataValue('roleId', encodeBigint(v as bigint)); }
        }
    }, {
        sequelize, schema, timestamps: false, indexes: [
            { fields: ['userId', 'guildId', 'roleId'] },
            { fields: ['guildId', 'roleId'] }
        ]
    });

    const q = (s: string): string => `"${s.replaceAll('"', '""')}"`;
    const t = <M extends Model>(m: ModelStatic<M>): string => `${q(schema)}.${q(m.tableName)}`;
    const c = <M extends Model>(m: ModelStatic<M>, ...keys: Array<keyof Attributes<M>>): string => {
        const attrs = m.getAttributes();
        return keys.map(k => q(attrs[k].field ?? String(k))).join(', ');
    };

    sequelize.addHook('beforeBulkSync', async () => {
        await sequelize.createSchema(q(schema), {});
    });

    sequelize.addHook('afterBulkSync', async () => {
        await sequelize.query(`
                DO $$
                BEGIN
                    IF NOT EXISTS (
                        SELECT 1 FROM pg_constraint
                        WHERE conname = 'fk_member'
                            AND conrelid = '${t(GuildMemberRole)}'::regclass
                    ) THEN
                        ALTER TABLE ${t(GuildMemberRole)}
                        ADD CONSTRAINT fk_member
                        FOREIGN KEY (${c(GuildMemberRole, 'userId', 'guildId')})
                        REFERENCES ${t(GuildMember)} (${c(GuildMember, 'userId', 'guildId')})
                        ON DELETE CASCADE;
                    END IF;

                    IF NOT EXISTS (
                        SELECT 1 FROM pg_constraint
                        WHERE conname = 'fk_role'
                            AND conrelid = '${t(GuildMemberRole)}'::regclass
                    ) THEN
                        ALTER TABLE ${t(GuildMemberRole)}
                        ADD CONSTRAINT fk_role
                        FOREIGN KEY (${c(GuildMemberRole, 'guildId', 'roleId')})
                        REFERENCES ${t(Role)} (${c(Role, 'guildId', 'id')})
                        ON DELETE CASCADE;
                    END IF;
                END $$;
            `);
    });

    return {
        sequelize,
        User,
        Guild,
        Role,
        GuildMember,
        GuildMemberRole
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
