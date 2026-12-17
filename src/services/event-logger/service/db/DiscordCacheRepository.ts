import type { PostgresDb } from '@blargbot/database';
import type { Attributes, BulkCreateOptions, CreationAttributes, Model, ModelStatic, Sequelize, Transaction } from 'sequelize';

import type { Guild, GuildMember, Role, User } from './DataModel.js';
import { DataModel } from './DataModel.js';

export class DiscordCacheRepository {
    readonly #sequelize: Sequelize;
    readonly #model: DataModel;

    public constructor(db: PostgresDb) {
        const sequelize = this.#sequelize = db.sequelize;
        this.#model = new DataModel(sequelize, 'event-logger');
    }

    public async getMember(guildId: bigint, userId: bigint): Promise<Attributes<GuildMember> | null> {
        const member = await this.#model.GuildMember.findOne({
            where: { guildId, userId }
        });
        return member?.get({ plain: true }) ?? null;
    }

    public async edit(): Promise<DiscordCacheTransaction> {
        const transaction = await this.#sequelize.transaction();
        return new DiscordCacheTransaction(this.#model, transaction);
    }
}

export type UpsertResult<T extends Model> = {
    readonly new: Attributes<T>;
    readonly old: Attributes<T> | undefined;
}
export type SetResult<T extends Model> = {
    readonly new: Attributes<T> | undefined;
    readonly old: Attributes<T> | undefined;
}
export type UpsertBulkResult<T extends Model> = Array<UpsertResult<T>>;
export type SetBulkResult<T extends Model> = Array<SetResult<T>>;
export type SetMemberRolesResult = {
    userId: bigint;
    addedRoles: Set<bigint>;
    removedRoles: Set<bigint>;
    unchangedRoles: Set<bigint>;
}

export type { DiscordCacheTransaction as CacheTransaction };
class DiscordCacheTransaction {
    readonly #model: DataModel;
    readonly #transaction: Transaction;
    #done = false;

    public constructor(model: DataModel, transaction: Transaction) {
        this.#model = model;
        this.#transaction = transaction;
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        if (!this.#done) {
            this.#done = true;
            await this.#transaction.rollback();
        }
    }

    public async commit(): Promise<void> {
        this.#done = true;
        await this.#transaction.commit();
    }

    async #lock(keys: string[]): Promise<void> {
        await this.#model.sequelize.query(
            'WITH ordered_keys AS MATERIALIZED (\n' +
            '    SELECT hashtextextended(key, 0) AS lock_id\n' +
            '    FROM unnest($1::text[]) AS locks(key)\n' +
            '    ORDER BY lock_id\n' +
            ')\n' +
            'SELECT pg_advisory_xact_lock(lock_id)\n' +
            'FROM ordered_keys\n',
            {
                bind: [keys.map(k => `discord-change-detector(${k})`)],
                transaction: this.#transaction
            }
        );
    }

    public async lockGuild(guildId: bigint): Promise<void> {
        await this.#lock([`guildId:${guildId}`]);
    }

    public async lockUsers(userIds: bigint[]): Promise<void> {
        await this.#lock(userIds.map(id => `userId:${id}`));
    }

    public async deleteGuild(guildId: bigint): Promise<void> {
        await this.#model.Guild.destroy({ where: { id: guildId }, transaction: this.#transaction });
    }

    public async getMember(guildId: bigint, userId: bigint): Promise<Attributes<GuildMember> | undefined> {
        const member = await this.#model.GuildMember.findOne({
            where: { guildId, userId },
            transaction: this.#transaction
        });
        return member?.get({ plain: true });
    }

    public async upsertGuild(guild: CreationAttributes<Guild>): Promise<Partial<UpsertResult<Guild>>> {
        const transaction = this.#transaction;
        const old = await this.#model.Guild.findOne({ where: { id: guild.id }, transaction });
        let created;
        if (guild.name !== null || old === null)
            [created] = await this.#model.Guild.upsert(guild, { transaction });
        return {
            new: created?.get({ plain: true }),
            old: old?.get({ plain: true })
        };
    }

    public async upsertUsers(users: Array<CreationAttributes<User>>): Promise<UpsertBulkResult<User>> {
        const transaction = this.#transaction;
        const oldUsers = [];
        for (const chunk of chunks(users, 10_000)) {
            oldUsers.push(await this.#model.User.findAll({
                where: { id: chunk.map(u => u.id) },
                transaction
            }));
        }
        const oldUserMap = new Map(oldUsers.flat().map(r => [r.id, r]));
        const writtenUsers = await this.#model.User.bulkCreate(
            users
                .filter(r => {
                    const old = oldUserMap.get(r.id);
                    return old?.username !== r.username
                        || old.avatar !== r.avatar
                        || (old.displayName ?? null) !== (r.displayName ?? null);
                }),
            {
                updateOnDuplicate: ['avatar', 'displayName', 'username'],
                transaction,
                returning: true
            }
        );
        const writtenUserMap = new Map(writtenUsers.map(r => [r.id, r]));
        return writtenUserMap.entries().map(x => ({
            old: oldUserMap.get(x[0])?.get({ plain: true }),
            new: x[1].get({ plain: true })
        })).toArray();
    }

    public async pruneMembers(guildId: bigint, userId: bigint[]): Promise<void> {
        const memberIds = await this.#model.GuildMember.findAll({ where: { guildId }, attributes: ['userId'], transaction: this.#transaction });
        const toRemove = new Set(memberIds.map(m => m.userId)).difference(new Set(userId));
        await this.deleteMembers(guildId, [...toRemove]);
    }

    public async deleteMembers(guildId: bigint, members: bigint[]): Promise<Array<Attributes<GuildMember>>> {
        const results = [];
        for (const chunk of chunks(members, 10_000)) {
            results.push(await this.#model.GuildMember.findAll({ where: { guildId, userId: chunk }, transaction: this.#transaction }));
            await this.#model.GuildMember.destroy({ where: { guildId, userId: chunk }, transaction: this.#transaction });
        }
        return results.flatMap(chunk => chunk.map(x => x.get({ plain: true })));
    }

    async #bulkPartialUpsert<T extends Model>(
        model: ModelStatic<T>,
        updateFields: Array<keyof Attributes<T>>,
        entries: Array<CreationAttributes<T>>,
        options: Omit<BulkCreateOptions<Attributes<T>>, 'updateOnDuplicate' | 'ignoreDuplicates'>
    ): Promise<T[]> {
        const groups = new Map<string, { fields: typeof updateFields; rows: Array<CreationAttributes<T>>; }>();
        for (const entry of entries) {
            const provided = updateFields.filter(f => entry[f] !== undefined);
            groups.getOrInsertComputed(JSON.stringify(provided), () => ({ fields: provided, rows: [] }))
                .rows.push(entry);
        }
        const results: T[] = [];
        for (const { fields, rows } of groups.values()) {
            const opt: BulkCreateOptions<Attributes<T>> = { ...options };
            if (fields.length === 0)
                opt.ignoreDuplicates = true;
            else
                opt.updateOnDuplicate = fields;
            results.push(...await model.bulkCreate(rows, opt));
        }

        return results;
    }

    public async upsertMembersByGuild(guildId: bigint, members: Array<Omit<CreationAttributes<GuildMember>, 'guildId'>>): Promise<UpsertBulkResult<GuildMember>> {
        const transaction = this.#transaction;
        const oldUsers = await this.#model.GuildMember.findAll({
            where: { guildId },
            transaction
        });
        const oldUserMap = new Map(oldUsers.map(r => [r.userId, r]));
        const writtenMembers = await this.#bulkPartialUpsert(
            this.#model.GuildMember,
            ['avatar', 'effectiveAvatar', 'displayName', 'effectiveDisplayName', 'timedOutUntil'],
            members.filter(r => {
                const old = oldUserMap.get(r.userId);
                return old === undefined
                    || r.avatar !== undefined && old.avatar !== r.avatar
                    || old.effectiveAvatar !== r.effectiveAvatar
                    || r.displayName !== undefined && old.displayName !== r.displayName
                    || old.effectiveDisplayName !== r.effectiveDisplayName
                    || r.timedOutUntil !== undefined && old.timedOutUntil?.epochMilliseconds !== r.timedOutUntil?.epochMilliseconds;
            }).map(r => ({ ...r, guildId })),
            {
                transaction,
                returning: true
            }
        );
        const writtenUserMap = new Map(writtenMembers.map(r => [r.userId, r]));
        return writtenUserMap.entries().map(x => ({
            old: oldUserMap.get(x[0])?.get({ plain: true }),
            new: x[1].get({ plain: true })
        })).toArray();
    }

    public async upsertMembersByUser(users: Array<{ id: bigint; displayName: string; avatar: string; }>): Promise<UpsertBulkResult<GuildMember>> {
        const transaction = this.#transaction;
        const existingMemberChunks = [];
        for (const chunk of chunks(users, 10_000)) {
            existingMemberChunks.push(await this.#model.GuildMember.findAll({
                where: { userId: chunk.map(x => x.id) },
                transaction
            }));
        }
        const existingMembers = existingMemberChunks.flat();
        const userMap = new Map(users.map(x => [x.id, x]));
        const writtenMembers = await this.#bulkPartialUpsert(
            this.#model.GuildMember,
            ['effectiveAvatar', 'effectiveDisplayName'],
            existingMembers.flatMap(m => {
                const user = userMap.get(m.userId);
                return user !== undefined
                    && (
                        m.avatar === null && m.effectiveAvatar !== user.avatar
                        || m.displayName === null && m.effectiveDisplayName !== user.displayName
                    ) ? [{
                        userId: m.userId,
                        guildId: m.guildId,
                        effectiveDisplayName: m.displayName ?? user.displayName,
                        effectiveAvatar: m.avatar ?? user.avatar
                    }] : [];
            }),
            {
                transaction,
                returning: true
            }
        );
        const oldLookup = existingMembers.reduce(
            (p, c) => {
                p.getOrInsertComputed(c.guildId, () => new Map())
                    .set(c.userId, c);
                return p;
            },
            new Map<bigint, Map<bigint, GuildMember>>()
        );
        return writtenMembers.map(m => ({
            old: oldLookup.get(m.guildId)?.get(m.userId)?.get({ plain: true }),
            new: m.get({ plain: true })
        }));
    }

    public async setRoles(guildId: bigint, roles: Array<Omit<CreationAttributes<Role>, 'guildId'>>): Promise<SetBulkResult<Role>> {
        if (!roles.some(r => r.id === guildId))
            roles = [{ id: guildId, name: '@everyone' }, ...roles];

        const transaction = this.#transaction;
        const targetRoleIds = new Set(roles.map(r => r.id));
        const oldRoles = await this.#model.Role.findAll({
            where: { guildId },
            transaction
        });
        const oldRoleMap = new Map(oldRoles.map(r => [r.id, r]));
        const writtenRoles = await this.#bulkPartialUpsert(
            this.#model.Role,
            ['name'],
            roles.filter(r => {
                const old = oldRoleMap.get(r.id);
                return old === undefined
                    || r.name !== undefined && old.name !== r.name;
            }).map(r => ({ ...r, guildId })),
            {
                transaction,
                returning: true
            }
        );
        const deletedRoleIds = oldRoles.filter(r => !targetRoleIds.has(r.id)).map(r => r.id);
        for (const chunk of chunks(deletedRoleIds, 10_000)) {
            await this.#model.Role.destroy({
                where: { guildId, id: chunk },
                transaction
            });
        }
        const writtenRoleMap = new Map(writtenRoles.map(r => [r.id, r]));
        return new Set([...deletedRoleIds, ...writtenRoleMap.keys()])
            .values()
            .map(id => ({
                old: oldRoleMap.get(id)?.get({ plain: true }),
                new: writtenRoleMap.get(id)?.get({ plain: true })
            }))
            .toArray();
    }

    public async upsertRole(guildId: bigint, role: Omit<CreationAttributes<Role>, 'guildId'>): Promise<SetResult<Role>> {
        const oldRole = await this.#model.Role.findOne({ where: { guildId, id: role.id }, transaction: this.#transaction });
        const [newRole] = await this.#model.Role.upsert({ ...role, guildId }, { transaction: this.#transaction, returning: true });
        return {
            new: newRole.get({ plain: true }),
            old: oldRole?.get({ plain: true })
        };
    }

    public async deleteRole(guildId: bigint, roleId: bigint): Promise<void> {
        await this.#model.Role.destroy({ where: { guildId, id: roleId }, transaction: this.#transaction });
    }

    public async setMembersRoles(guildId: bigint, members: Array<{ userId: bigint; roleIds: bigint[]; }>): Promise<SetMemberRolesResult[]> {
        if (members.length === 0)
            return [];

        const roleLookup = new Map(members.map(m => [m.userId, new Set([guildId, ...m.roleIds])]));
        const guildMemberRoles = await this.#model.GuildMemberRole.findAll({
            where: { guildId },
            transaction: this.#transaction
        });
        const deleted = guildMemberRoles.filter(r => roleLookup.get(r.userId)?.has(r.roleId) === false);
        for (const chunk of chunks(deleted, 10_000)) {
            await this.#model.GuildMemberRole.destroy({
                where: {
                    id: chunk.map(x => x.id)
                },
                transaction: this.#transaction
            });
        }
        const created = await this.#model.GuildMemberRole.bulkCreate(
            roleLookup
                .entries()
                .flatMap(([userId, roleIds]) => roleIds.values().map(roleId => ({ roleId, guildId, userId })))
                .toArray(),
            {
                ignoreDuplicates: true,
                returning: true,
                transaction: this.#transaction
            }
        );
        const results = new Map<bigint, SetMemberRolesResult>();
        for (const { userId, roleId } of deleted) {
            results
                .getOrInsertComputed(userId, userId => ({ userId, addedRoles: new Set(), removedRoles: new Set(), unchangedRoles: new Set() }))
                .removedRoles.add(roleId);
        }
        for (const { userId, roleId } of created) {
            results
                .getOrInsertComputed(userId, userId => ({ userId, addedRoles: new Set(), removedRoles: new Set(), unchangedRoles: new Set() }))
                .addedRoles.add(roleId);
        }
        for (const { userId, roleIds } of members) {
            const result = results.get(userId);
            if (result === undefined)
                continue;
            for (const roleId of roleIds.filter(r => !created.some(x => x.roleId === r))) {
                result.unchangedRoles.add(roleId);
            }
        }
        return results.values().toArray();
    }
};

function* chunks<T>(source: T[], chunkSize: number): Generator<T[], void, void> {
    for (let i = 0; i < source.length; i += chunkSize)
        yield source.slice(i, i + chunkSize);
}
