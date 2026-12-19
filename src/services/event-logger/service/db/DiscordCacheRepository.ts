import type { PostgresDb } from '@blargbot/database';
import type { Attributes, Model, ModelStatic, Sequelize } from 'sequelize';
import { QueryTypes } from 'sequelize';

import type { GuildMember, User } from './DataModel.js';
import { DataModel } from './DataModel.js';

export class DiscordCacheRepository {
    readonly #sequelize: Sequelize;
    readonly #model: DataModel;
    readonly #upsertUsersSQL: string;
    readonly #upsertMembersSQL: string;

    public constructor(db: PostgresDb) {
        const sequelize = this.#sequelize = db.sequelize;
        this.#model = new DataModel(sequelize, 'event-logger');

        const member = this.#model.GuildMember;
        const user = this.#model.User;

        const mc = c(member);
        const mi = i<keyof UpsertMembersQueryBindings>({
            guildIds: ['BIGINT[]', mc.guildId],
            userIds: ['BIGINT[]', mc.userId],
            nickNames: ['VARCHAR[]', mc.nickName],
            avatarHashes: ['VARCHAR[]', mc.avatarHash],
            timedOutUntils: ['TIMESTAMPTZ[]', mc.timedOutUntil],
            roles: ['JSONB[]', mc.roles]
        });
        const mu = mi.slice(2);
        this.#upsertMembersSQL =
            `INSERT INTO ${t(member)} AS gm (${mi.map(x => x.column).join(',')})\n` +
            `SELECT ${mi.map(x => x.type === 'JSONB[]'
                ? `ARRAY(SELECT jsonb_array_elements_text(incoming.${x.column})::BIGINT)`
                : `incoming.${x.column}`
            ).join(',')}\n` +
            `FROM UNNEST(${mi.map(x => `$${x.name}::${x.type}`).join(',')}) AS incoming (${mi.map(x => x.column).join(',')})\n` +
            `ON CONFLICT (${mc.guildId},${mc.userId})\n` +
            `DO UPDATE SET ${mu.map(x => `${x.column} = EXCLUDED.${x.column}`).join(',')}\n` +
            `WHERE ${mu.map(x => `gm.${x.column} IS DISTINCT FROM EXCLUDED.${x.column}`).join(' OR ')}\n` +
            `RETURNING WITH (OLD AS o, NEW AS n) ${[
                `(o.${mc.guildId} IS NULL) AS "created"`,
                `n.${mc.guildId} AS ${mc.guildId}`,
                `n.${mc.userId} AS ${mc.userId}`,
                ...mu.flatMap(x => [
                    `n.${x.column} AS ${x.column}`,
                    `o.${x.column} AS ${x.column.old}`
                ])
            ].join(',')};`;

        const uc = c(user);
        const ui = i<keyof UpsertUsersQueryBindings>({
            ids: ['BIGINT[]', uc.id],
            usernames: ['VARCHAR[32]', uc.username],
            discriminators: ['VARCHAR[4]', uc.discriminator],
            displayNames: ['VARCHAR[32]', uc.displayName],
            avatarHashes: ['VARCHAR[34]', uc.avatarHash]
        });
        const uMC = [mc.guildId, mc.nickName, mc.avatarHash];
        const uu = ui.slice(1);
        this.#upsertUsersSQL =
            'WITH changed_users AS (\n' +
            `  INSERT INTO ${t(user)} AS u (${ui.map(x => x.column).join(',')})\n` +
            '  SELECT *\n' +
            `  FROM UNNEST(${ui.map(x => `$${x.name}::${x.type}`).join(',')}) AS incoming (${ui.map(x => x.column).join(',')})\n` +
            `  ON CONFLICT (${uc.id})\n` +
            `  DO UPDATE SET ${uu.map(x => `${x.column} = EXCLUDED.${x.column}`).join(',')}\n` +
            `  WHERE ${uu.map(x => `u.${x.column} IS DISTINCT FROM EXCLUDED.${x.column}`).join(' OR ')}\n` +
            `  RETURNING WITH (OLD AS o, NEW AS n) ${[
                `n.${uc.id} AS ${uc.id}`,
                ...uu.flatMap(x => [
                    `n.${x.column} AS ${x.column}`,
                    `o.${x.column} AS ${x.column.old}`
                ])
            ].join(',')}\n` +
            ')\n' +
            `SELECT cu.*,${uMC.map(x => `gm.${x} AS ${x.fromMember}`).join(',')}\n` +
            'FROM changed_users cu\n' +
            `INNER JOIN ${t(member)} gm ON gm.${mc.userId} = cu.${uc.id}\n` +
            'WHERE (\n' +
            `  gm.${mc.nickName} IS NULL AND\n` +
            `  COALESCE(cu.${uc.displayName}, cu.${uc.username}) IS DISTINCT FROM COALESCE(cu.${uc.displayName.old}, cu.${uc.username.old})\n` +
            ') OR (\n' +
            `  gm.${mc.avatarHash} IS NULL AND\n` +
            `  cu.${uc.avatarHash} IS DISTINCT FROM cu.${uc.avatarHash.old}\n` +
            ');';
    }

    public async upsertUsers(users: Iterable<User>): Promise<UpsertedUser[]> {
        const results = [];
        for (const chunk of chunks(users, cmpById, 10_000)) {
            results.push(await this.#sequelize.query<UpsertUsersQueryResult>(
                this.#upsertUsersSQL,
                {
                    type: QueryTypes.SELECT,
                    bind: {
                        ids: chunk.map(x => encodeBigint(x.id)),
                        usernames: chunk.map(x => x.username.slice(0, 32)),
                        discriminators: chunk.map(x => x.discriminator.slice(0, 4)),
                        displayNames: chunk.map(x => x.displayName?.slice(0, 32) ?? null),
                        avatarHashes: chunk.map(x => x.avatarHash?.slice(0, 34) ?? null)
                    } satisfies UpsertUsersQueryBindings
                }
            ));
        }
        return results.flat().reduce(
            (p, c) => {
                p.getOrInsertComputed(c.id, () => []).push(c);
                return p;
            },
            new Map<string, UpsertUsersQueryResult[]>()
        ).values().map(x => ({
            id: decodeBigint(x[0].id),
            username: {
                new: x[0].username,
                old: x[0].usernameOld
            },
            discriminator: {
                new: x[0].discriminator,
                old: x[0].discriminatorOld
            },
            displayName: {
                new: x[0].displayName,
                old: x[0].displayNameOld
            },
            avatarHash: {
                new: x[0].avatarHash,
                old: x[0].avatarHashOld
            },
            guilds: new Map(x.map(x => [BigInt(x.guildIdFromMember), {
                nickName: x.nickNameFromMember,
                avatarHash: x.avatarHashFromMember
            }]))
        })).toArray();
    }

    public async upsertGuildMembers(members: Iterable<GuildMember>): Promise<UpsertedGuildMember[]> {
        const results = [];
        for (const chunk of chunks(members, cmpMember, 10_000)) {
            results.push(await this.#sequelize.query<UpsertMembersQueryResult>(
                this.#upsertMembersSQL,
                {
                    type: QueryTypes.SELECT,
                    bind: {
                        guildIds: chunk.map(x => encodeBigint(x.guildId)),
                        userIds: chunk.map(x => encodeBigint(x.userId)),
                        nickNames: chunk.map(x => x.nickName?.slice(0, 32) ?? null),
                        avatarHashes: chunk.map(x => x.avatarHash?.slice(0, 34) ?? null),
                        timedOutUntils: chunk.map(x => encodeTimestamp(x.timedOutUntil)),
                        roles: chunk.map(x => JSON.stringify([...x.roles].sort().map(encodeBigint)))
                    } satisfies UpsertMembersQueryBindings
                }
            ));
        }
        return results.flat().map(x => ({
            created: x.created,
            guildId: decodeBigint(x.guildId),
            userId: decodeBigint(x.userId),
            nickName: pickChanged(x, 'nickName'),
            avatarHash: pickChanged(x, 'avatarHash'),
            timeout: pickChanged(x, 'timedOutUntil', decodeTimestamp),
            roles: pickChanged(x, 'roles', v => new Set(v.map(decodeBigint)))
        }));
    }

    public async deleteGuild(guildId: bigint): Promise<void> {
        await this.#model.GuildMember.destroy({
            where: { guildId }
        });
    }

    public async deleteRole(guildId: bigint, roleId: bigint): Promise<void> {
        const columns = c(this.#model.GuildMember);
        await this.#sequelize.query(
            `UPDATE ${t(this.#model.GuildMember)}\n` +
            `SET ${columns.roles} = array_remove(${columns.roles}, $roleId)\n` +
            `WHERE ${columns.guildId} = $guildId\n` +
            `  AND $roleId = ANY(${columns.roles})`,
            {
                bind: {
                    guildId: encodeBigint(guildId),
                    roleId: encodeBigint(roleId)
                }
            }
        );
    }

    public async pruneRoles(guildId: bigint, roleIds: bigint[]): Promise<void> {
        const columns = c(this.#model.GuildMember);
        await this.#sequelize.query(
            `UPDATE ${t(this.#model.GuildMember)}\n` +
            `SET ${columns.roles} = ARRAY(\n` +
            '  SELECT value\n' +
            `  FROM UNNEST(${columns.roles}) WITH ORDINALITY AS t(value, ord)\n` +
            '  WHERE value = ANY($roleIds::BIGINT[])\n' +
            '  ORDER BY ord' +
            ')\n' +
            `WHERE ${columns.guildId} = $guildId\n` +
            '  AND EXISTS (\n' +
            '    SELECT 1\n' +
            `    FROM UNNEST(${columns.roles}) as r(value)\n` +
            '    WHERE NOT (r.value = ANY($roleIds::BIGINT[]))\n' +
            '  );',
            {
                bind: {
                    guildId: encodeBigint(guildId),
                    roleIds: roleIds.map(encodeBigint)
                }
            }
        );
    }

    public async deleteGuildMember(guildId: bigint, userId: bigint): Promise<GuildMember | undefined> {
        const columns = c(this.#model.GuildMember);
        const result = await this.#sequelize.query(
            `DELETE FROM ${t(this.#model.GuildMember)}\n` +
            `WHERE ${columns.guildId} = $guildId\n` +
            `  AND ${columns.userId} = $userId\n` +
            'RETURNING *',
            {
                type: QueryTypes.SELECT,
                bind: {
                    guildId: encodeBigint(guildId),
                    userId: encodeBigint(userId)
                },
                model: this.#model.GuildMember,
                mapToModel: true
            }
        );
        return result.at(0)?.get({ plain: true });
    }

    public async getUser(userId: bigint): Promise<User | undefined> {
        const result = await this.#model.User.findOne({
            where: { id: userId }
        });
        return result?.get({ plain: true });
    }

    public async getGuildMember(guildId: bigint, userId: bigint): Promise<GuildMember | undefined> {
        const result = await this.#model.GuildMember.findOne({
            where: { guildId, userId }
        });
        return result?.get({ plain: true });
    }
}
function encodeBigint(value: bigint): string {
    return BigInt.asIntN(64, value).toString();
}
function decodeBigint(value: string): bigint {
    return BigInt.asUintN(64, BigInt(value));
}
function encodeTimestamp(value: Temporal.Instant | null): Date | null {
    return value === null ? null : new Date(value.epochMilliseconds);
}
function decodeTimestamp(value: Date | null): Temporal.Instant | null {
    return value === null ? null : Temporal.Instant.fromEpochMilliseconds(value.getTime());
}
interface UpsertUsersQueryBindings {
    ids: string[];
    usernames: string[];
    discriminators: string[];
    displayNames: Array<string | null>;
    avatarHashes: Array<string | null>;
}
interface UpsertUsersQueryResult {
    id: string;
    username: string;
    usernameOld: string;
    discriminator: string;
    discriminatorOld: string;
    displayName: string | null;
    displayNameOld: string | null;
    avatarHash: string | null;
    avatarHashOld: string | null;
    guildIdFromMember: string;
    nickNameFromMember: string | null;
    avatarHashFromMember: string | null;
}
interface UpsertMembersQueryBindings {
    guildIds: string[];
    userIds: string[];
    nickNames: Array<string | null>;
    avatarHashes: Array<string | null>;
    timedOutUntils: Array<Date | null>;
    roles: string[];
}
interface UpsertMembersQueryResult {
    created: boolean;
    guildId: string;
    userId: string;
    nickName: string | null;
    nickNameOld: string | null;
    avatarHash: string | null;
    avatarHashOld: string | null;
    timedOutUntil: Date | null;
    timedOutUntilOld: Date | null;
    roles: string[];
    rolesOld: string[] | null;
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
    id: bigint;
    discriminator: ChangedValue<string>;
    avatarHash: ChangedValue<string | null>;
    username: ChangedValue<string>;
    displayName: ChangedValue<string | null>;
    guilds: Map<bigint, {
        nickName: string | null;
        avatarHash: string | null;
    }>;
}

export interface UpsertedGuildMember {
    created: boolean;
    guildId: bigint;
    userId: bigint;
    avatarHash: ChangedValue<string | null>;
    nickName: ChangedValue<string | null>;
    timeout: ChangedValue<Temporal.Instant | null>;
    roles: ChangedValue<Set<bigint>>;
}

function* chunks<T>(source: Iterable<T>, cmp: (a: T, b: T) => number, chunkSize: number): Generator<T[], void, void> {
    const s = Array.isArray(source)
        ? (source as T[]).toSorted(cmp)
        : [...source].sort(cmp);
    for (let i = 0; i < s.length; i += chunkSize)
        yield s.slice(i, i + chunkSize);
}
type ColumnName = string & { old: string; fromMember: string; };
function q(s: string): string {
    return `"${s.replaceAll('"', '""')}"`;
}
function t<M extends Model>(m: ModelStatic<M>): string {
    return `${q('event-logger')}.${q(m.tableName)}`;
}
function c<M extends Model>(m: ModelStatic<M>): Record<keyof Attributes<M>, ColumnName> {
    const attrs = m.getAttributes();
    return Object.fromEntries(Object.entries(attrs).map(([key, attr]) => [
        key as keyof Attributes<M>,
        Object.assign(new String(q(attr.field ?? key)), {
            old: q(`${attr.field ?? key}Old`),
            fromMember: q(`${attr.field ?? key}FromMember`)
        }) as ColumnName
    ]));
};
function i<T extends string>(config: { [P in T]: [type: string, column: ColumnName] }): Array<{ name: `${T}`; type: string; column: ColumnName; }> {
    return Object.entries(config).map(([name, [type, column]]) => ({ name, type, column }));
};

function makeIdComparer<K extends PropertyKey>(...keys: K[]): (a: Record<K, bigint>, b: Record<K, bigint>) => -1 | 0 | 1 {
    return (a, b) => {
        for (const k of keys) {
            const ak = a[k];
            const bk = b[k];
            if (ak < bk)
                return -1;
            if (ak > bk)
                return 1;
        }
        return 0;
    };
}

const cmpById = makeIdComparer('id');
const cmpMember = makeIdComparer('guildId', 'userId');
