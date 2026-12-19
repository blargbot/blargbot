import type { PostgresDb } from '@blargbot/database';
import type { Attributes, Model, ModelStatic, Sequelize } from 'sequelize';
import { DataTypes, Op, QueryTypes } from 'sequelize';

import type { User } from './DataModel.js';
import { DataModel, decodeBigint, decodeInstant, encodeBigint, encodeInstant } from './DataModel.js';

/** What a caller supplies for an upsert. `deletedTimestamp` is managed here: an upsert always marks the member as present. */
export type UserInput = Omit<User, 'deletedTimestamp'>;

export class DiscordCacheRepository {
    readonly #sequelize: Sequelize;
    readonly #model: DataModel;
    readonly #upsertSql: string;
    readonly #deleteRoleSql: string;
    readonly #pruneRolesSql: string;

    public constructor(db: PostgresDb) {
        const sequelize = this.#sequelize = db.sequelize;
        this.#model = new DataModel(sequelize, 'event-logger');

        this.#upsertSql = writeUpsertSql(this.#model.User);
        this.#deleteRoleSql = writeDeleteRoleSql(this.#model.User);
        this.#pruneRolesSql = writePruneRolesSql(this.#model.User);
    }

    public async upsertUsers(members: Iterable<UserInput>): Promise<UpsertedUser[]> {
        const results = [];
        for (const chunk of chunks(members, cmpMember, 10_000)) {
            results.push(await this.#sequelize.query<UpsertUsersQueryResult>(
                this.#upsertSql,
                {
                    type: QueryTypes.SELECT,
                    bind: {
                        guildIds: chunk.map(x => encodeBigint(x.guildId)),
                        userIds: chunk.map(x => encodeBigint(x.userId)),
                        usernames: chunk.map(x => x.username.slice(0, 32)),
                        discriminators: chunk.map(x => x.discriminator.slice(0, 4)),
                        globalNames: chunk.map(x => x.globalName?.slice(0, 32) ?? null),
                        guildNames: chunk.map(x => x.guildName?.slice(0, 32) ?? null),
                        globalAvatars: chunk.map(x => x.globalAvatar?.slice(0, 34) ?? null),
                        guildAvatars: chunk.map(x => x.guildAvatar?.slice(0, 34) ?? null),
                        timedOutUntils: chunk.map(x => encodeInstant(x.timedOutUntil)),
                        roles: chunk.map(x => JSON.stringify([...x.roles].sort().map(encodeBigint)))
                    } satisfies UpsertUsersQueryBindings
                }
            ));
        }
        return results.flat().map(x => {
            return {
                created: x.created,
                guildId: decodeBigint(x.guildId),
                userId: decodeBigint(x.userId),
                username: pickChanged(x, 'username'),
                discriminator: pickChanged(x, 'discriminator'),
                globalName: pickChanged(x, 'globalName'),
                guildName: pickChanged(x, 'guildName'),
                globalAvatar: pickChanged(x, 'globalAvatar'),
                guildAvatar: pickChanged(x, 'guildAvatar'),
                timedOutUntil: pickChanged(x, 'timedOutUntil', decodeInstant),
                roles: pickChanged(x, 'roles', v => new Set(v.map(decodeBigint)))
            };
        });
    }

    public async deleteGuild(guildId: bigint): Promise<void> {
        await this.#model.User.destroy({
            where: { guildId }
        });
    }

    public async deleteRole(guildId: bigint, roleId: bigint): Promise<void> {
        await this.#sequelize.query(this.#deleteRoleSql, {
            bind: {
                guildId: encodeBigint(guildId),
                roleId: encodeBigint(roleId)
            } satisfies DeleteRoleQueryBindings
        });
    }

    public async pruneRoles(guildId: bigint, roleIds: bigint[]): Promise<void> {
        await this.#sequelize.query(this.#pruneRolesSql, {
            bind: {
                guildId: encodeBigint(guildId),
                roleIds: roleIds.map(encodeBigint)
            } satisfies PruneRolesQueryBindings
        });
    }

    public async pruneMembers(guildId: bigint, userIds: bigint[]): Promise<void> {
        const stack = new AsyncDisposableStack();
        const transaction = await this.#sequelize.transaction();
        stack.defer(() => transaction.rollback());

        const aliveUsers = await this.#model.User.findAll({
            where: { guildId, deletedTimestamp: null },
            attributes: ['userId'],
            transaction
        });
        const toDelete = new Set(aliveUsers.map(x => x.userId));
        for (const userId of userIds)
            toDelete.delete(userId);

        const leaveDate = Temporal.Now.instant();
        for (const chunk of chunks(toDelete, cmpBigint, 10_000)) {
            await this.#model.User.update({
                deletedTimestamp: leaveDate
            }, {
                where: { guildId, userId: chunk },
                transaction
            });
        }

        await transaction.commit();
        transaction.rollback = () => Promise.resolve();
    }

    public async markGuildMemberLeft(guildId: bigint, userId: bigint): Promise<User | undefined> {
        const [, result] = await this.#model.User.update({
            deletedTimestamp: Temporal.Now.instant()
        }, {
            where: { guildId, userId, deletedTimestamp: null },
            returning: true
        });
        return result.at(0)?.get({ plain: true });
    }

    public async purgeLeftMembers(olderThan: Temporal.Instant): Promise<void> {
        await this.#model.User.destroy({
            where: {
                deletedTimestamp: {
                    [Op.lt]: encodeInstant(olderThan)
                }
            }
        });
    }

    public async getGuildMember(guildId: bigint, userId: bigint): Promise<User | undefined> {
        const result = await this.#model.User.findOne({
            where: { guildId, userId }
        });
        return result?.get({ plain: true });
    }
}

interface UpsertUsersQueryBindings {
    guildIds: bigint[];
    userIds: bigint[];
    usernames: string[];
    discriminators: string[];
    globalNames: Array<string | null>;
    guildNames: Array<string | null>;
    globalAvatars: Array<string | null>;
    guildAvatars: Array<string | null>;
    timedOutUntils: Array<Temporal.Instant | null>;
    roles: string[];
}
interface UpsertUsersQueryResult {
    created: boolean;
    guildId: bigint;
    userId: bigint;
    username: string;
    usernameOld: string;
    discriminator: string;
    discriminatorOld: string;
    globalName: string | null;
    globalNameOld: string | null;
    guildName: string | null;
    guildNameOld: string | null;
    globalAvatar: string | null;
    globalAvatarOld: string | null;
    guildAvatar: string | null;
    guildAvatarOld: string | null;
    timedOutUntil: Temporal.Instant | null;
    timedOutUntilOld: Temporal.Instant | null;
    roles: bigint[];
    rolesOld: bigint[] | null;
}
interface DeleteRoleQueryBindings {
    guildId: bigint;
    roleId: bigint;
}
interface PruneRolesQueryBindings {
    guildId: bigint;
    roleIds: bigint[];
}

type StripPostfix<T, P extends string> = T extends `${infer R}${P}` ? R : never
function pickChanged<
    R extends { readonly created?: boolean; },
    K extends StripPostfix<keyof R, 'Old'> & keyof R
>(record: R, key: K): ChangedValue<R[K]>
function pickChanged<
    R extends { readonly created?: boolean; },
    K extends StripPostfix<keyof R, 'Old'> & keyof R,
    T
>(record: R, key: K, transform: (value: R[K]) => T): ChangedValue<T>
function pickChanged(record: { [key: string]: unknown; created?: boolean; }, key: string, transform: (value: unknown) => unknown = x => x): ChangedValue<unknown> {
    const old = record[`${key}Old`];
    const current = transform(record[key]);
    return {
        new: current,
        old: record.created === true ? current : transform(old)
    };
}

export interface ChangedValue<T> {
    old: T;
    new: T;
}

export interface UpsertedUser {
    created: boolean;
    guildId: bigint;
    userId: bigint;
    username: ChangedValue<string>;
    discriminator: ChangedValue<string>;
    globalName: ChangedValue<string | null>;
    guildName: ChangedValue<string | null>;
    globalAvatar: ChangedValue<string | null>;
    guildAvatar: ChangedValue<string | null>;
    timedOutUntil: ChangedValue<Temporal.Instant | null>;
    roles: ChangedValue<Set<bigint>>;
}

function* chunks<T>(source: Iterable<T>, cmp: (a: T, b: T) => number, chunkSize: number): Generator<T[], void, void> {
    const s = Array.isArray(source)
        ? (source as T[]).toSorted(cmp)
        : [...source].sort(cmp);
    for (let i = 0; i < s.length; i += chunkSize)
        yield s.slice(i, i + chunkSize);
}
type ColumnInfo = { name: string; type: DataTypes.AbstractDataType; };
function q(s: string): string {
    return `"${s.replaceAll('"', '""')}"`;
}
function t<M extends Model>(m: ModelStatic<M>): string {
    return `${q('event-logger')}.${q(m.tableName)}`;
}
function c<M extends Model>(m: ModelStatic<M>): Record<keyof Attributes<M>, ColumnInfo> {
    const attrs = m.getAttributes();
    return Object.fromEntries(Object.entries(attrs).map(([key, attr]) => [
        key as keyof Attributes<M>,
        {
            name: q(attr.field ?? key),
            type: attr.type as DataTypes.AbstractDataType,
            toString() {
                return this.name;
            }
        }
    ]));
}
function sql(template: TemplateStringsArray, ...args: string[]): string {
    const rawArr = [];
    let i = 0;
    for (; i < args.length; i++) {
        rawArr.push(template[i], args[i]);
    }
    rawArr.push(template[i]);
    const raw = rawArr.join('');

    const indent = raw.match(/^[ \t]*(?=\S)/gm)
        ?.reduce((min, line) => Math.min(min, line.length), Infinity) ?? 0;

    return raw.replace(new RegExp(`^[ \\t]{0,${indent}}`, 'gm'), '')
        .replace(/^(?:[ \t]*\r?\n)+|(?:\r?\n[ \t]*)+$/g, '');
}

function cmpBigint(a: bigint, b: bigint): -1 | 0 | 1 {
    if (a < b)
        return -1;
    if (a > b)
        return 1;
    return 0;
}

function makeIdComparer<K extends PropertyKey>(...keys: K[]): (a: Record<K, bigint>, b: Record<K, bigint>) => -1 | 0 | 1 {
    return (a, b) => {
        for (const k of keys) {
            const res = cmpBigint(a[k], b[k]);
            if (res !== 0)
                return res;
        }
        return 0;
    };
}

const cmpMember = makeIdComparer('guildId', 'userId');

function writeUpsertSql(table: DataModel['User']): string {
    const x = c(table);
    const $ = bindingProps<UpsertUsersQueryBindings>();
    const o = outputProps<UpsertUsersQueryResult>();

    const inserts: Array<{ column: ColumnInfo; select?: (name: string) => string; binding: string; type?: DataTypes.AbstractDataType; }> = [
        { column: x.guildId, binding: $.guildIds },
        { column: x.userId, binding: $.userIds },
        { column: x.username, binding: $.usernames },
        { column: x.discriminator, binding: $.discriminators },
        { column: x.globalName, binding: $.globalNames },
        { column: x.guildName, binding: $.guildNames },
        { column: x.globalAvatar, binding: $.globalAvatars },
        { column: x.guildAvatar, binding: $.guildAvatars },
        { column: x.timedOutUntil, binding: $.timedOutUntils },
        {
            column: x.roles,
            select: c => `ARRAY(
                SELECT e.v::${(x.roles.type as DataTypes.AbstractDataType & { type: DataTypes.AbstractDataType; }).type.toSql()} 
                FROM jsonb_array_elements_text(${c}) WITH ORDINALITY AS e(v, ord) 
                ORDER BY e.ord
            )`.replace(/\r?\n\s+/g, ''),
            binding: $.roles,
            type: DataTypes.JSONB()
        }
    ];

    const updates: Array<{ column: ColumnInfo; where?: (name: string) => string; value?: (name: string) => string; }> = [
        { column: x.username },
        { column: x.discriminator },
        { column: x.globalName },
        { column: x.guildName },
        { column: x.globalAvatar },
        { column: x.guildAvatar },
        { column: x.timedOutUntil },
        { column: x.roles },
        {
            column: x.deletedTimestamp,
            where: () => 'NOT NULL',
            value: () => 'NULL'
        }
    ];
    const noOp = (v: string): string => v;
    const distinctFrom = (v: string): string => `DISTINCT FROM ${v}`;

    return sql`
        INSERT INTO ${t(table)} AS u (${inserts.map(x => x.column.name).join(',')})
        SELECT ${inserts.map(x => (x.select ?? noOp)(`incoming.${x.column.name}`)).join(',')}
        FROM UNNEST(${inserts.map(x => `${x.binding}::${DataTypes.ARRAY(x.type ?? x.column.type).toSql()}`).join(',')})
        AS incoming (${inserts.map(x => x.column.name).join(',')})
        ON CONFLICT (${x.guildId.name},${x.userId.name}) 
        DO UPDATE SET ${updates.map(x => `${x.column.name} = ${(x.value ?? noOp)(`EXCLUDED.${x.column.name}`)}`).join(',')}
        WHERE ${updates.map(x => `u.${x.column.name} IS ${(x.where ?? distinctFrom)(`EXCLUDED.${x.column.name}`)}`).join(' OR ')}
        RETURNING
            (OLD.${x.guildId.name} IS NULL OR OLD.${x.deletedTimestamp.name} IS NOT NULL) AS ${o.created},
            NEW.${x.guildId.name} AS ${o.guildId},
            NEW.${x.userId.name} AS ${o.userId},
            NEW.${x.username.name} AS ${o.username},
            NEW.${x.discriminator.name} AS ${o.discriminator},
            NEW.${x.globalName.name} AS ${o.globalName},
            NEW.${x.guildName.name} AS ${o.guildName},
            NEW.${x.globalAvatar.name} AS ${o.globalAvatar},
            NEW.${x.guildAvatar.name} AS ${o.guildAvatar},
            NEW.${x.timedOutUntil.name} AS ${o.timedOutUntil},
            NEW.${x.roles.name} AS ${o.roles},
            OLD.${x.username.name} AS ${o.usernameOld},
            OLD.${x.discriminator.name} AS ${o.discriminatorOld},
            OLD.${x.globalName.name} AS ${o.globalNameOld},
            OLD.${x.guildName.name} AS ${o.guildNameOld},
            OLD.${x.globalAvatar.name} AS ${o.globalAvatarOld},
            OLD.${x.guildAvatar.name} AS ${o.guildAvatarOld},
            OLD.${x.timedOutUntil.name} AS ${o.timedOutUntilOld},
            OLD.${x.roles.name} as ${o.rolesOld}
        ;
    `;
}

function writeDeleteRoleSql(table: DataModel['User']): string {
    const x = c(table);
    const $ = bindingProps<DeleteRoleQueryBindings>();
    return sql`
        UPDATE ${t(table)}
        SET ${x.roles.name} = array_remove(${x.roles.name}, ${$.roleId})
        WHERE ${x.guildId.name} = ${$.guildId}
            AND ${$.roleId} = ANY(${x.roles.name});
    `;
}

function writePruneRolesSql(table: DataModel['User']): string {
    const x = c(table);
    const $ = bindingProps<PruneRolesQueryBindings>();
    return sql`
        UPDATE ${t(table)}
        SET ${x.roles.name} = ARRAY(
            SELECT value
            FROM UNNEST(${x.roles.name}) WITH ORDINALITY AS t(value, ord)
            WHERE value = ANY(${$.roleIds}::${x.roles.type.toSql()})
            ORDER BY ord
        )
        WHERE ${x.guildId.name} = ${$.guildId} AND EXISTS (
            SELECT 1
            FROM UNNEST(${x.roles.name}) as r(value)
            WHERE NOT (r.value = ANY(${$.roleIds}::${x.roles.type.toSql()}))
        );
    `;
}

function bindingProps<T>(): { [P in string & keyof T]: string } {
    type Result = { [P in string & keyof T]: string };
    return new Proxy<Partial<Result>>({}, {
        get(_, p) {
            if (typeof p !== 'string')
                return undefined;
            return _[p as string & keyof T] ??= `$${p}`;
        }
    }) as Result;
}
function outputProps<T>(): { [P in string & keyof T]: string } {
    type Result = { [P in string & keyof T]: string };
    return new Proxy<Partial<Result>>({}, {
        get(_, p) {
            if (typeof p !== 'string')
                return undefined;
            return _[p as string & keyof T] ??= q(p);
        }
    }) as Result;
}
