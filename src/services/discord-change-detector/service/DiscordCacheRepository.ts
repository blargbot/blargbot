import type { PostgresDb } from '@blargbot/database';
import type { Attributes, BulkCreateOptions, CreationAttributes, Model, ModelStatic, Sequelize, Transaction } from 'sequelize';
import { Op } from 'sequelize';

import type { Guild, GuildMember, Role, User } from './DataModel.js';
import { DataModel } from './DataModel.js';

export class DiscordCacheRepository {
    readonly #sequelize: Sequelize;
    readonly #model: DataModel;

    public constructor(db: PostgresDb) {
        const sequelize = this.#sequelize = db.sequelize;
        this.#model = new DataModel(sequelize, 'discord-change-cache');
    }

    public async edit(): Promise<DiscordCacheTransaction> {
        const transaction = await this.#sequelize.transaction();
        return new DiscordCacheTransaction(this.#model, transaction);
    }

    public async deleteGuild(guildId: bigint): Promise<void> {
        await this.#model.Guild.destroy({ where: { id: guildId } });
    }

    public async getGuildsPerUser(userIds: bigint[]): Promise<Map<bigint, bigint[]>> {
        const results = [];
        for (const chunk of chunks(userIds, 10_000)) {
            results.push(await this.#model.GuildMember.findAll({
                where: { userId: chunk }
            }));
        }
        return results.flat().reduce((p, m) => {
            p.getOrInsertComputed(m.userId, () => []).push(m.guildId);
            return p;
        }, new Map<bigint, bigint[]>());
    }
}

type UpsertResult<T extends Model> = {
    readonly new: Attributes<T>;
    readonly old: Attributes<T> | undefined;
}
type SetResult<T extends Model> = {
    readonly new: Attributes<T> | undefined;
    readonly old: Attributes<T> | undefined;
}
type UpsertBulkResult<T extends Model> = Array<UpsertResult<T>>;
type SetBulkResult<T extends Model> = Array<SetResult<T>>;
type SetMemberRolesResult = {
    userId: bigint;
    addedRoles: bigint[];
    removedRoles: bigint[];
    unchangedRoles: bigint[];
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

    async #lock(key: string): Promise<void> {
        await this.#model.sequelize.query(
            'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
            { bind: [`discord-change-detector(${key})`], transaction: this.#transaction }
        );
    }

    public async lockGuild(guildId: bigint): Promise<void> {
        await this.#lock(`guildId:${guildId}`);
    }

    public async lockUsers(): Promise<void> {
        await this.#lock('users');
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
                        || (old.avatar ?? null) !== (r.avatar ?? null)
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

    public async deleteMembers(guildId: bigint, members: bigint[]): Promise<void> {
        await this.#model.GuildMember.destroy({ where: { guildId, userId: members }, transaction: this.#transaction });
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

    public async setMembers(guildId: bigint, members: Array<Omit<CreationAttributes<GuildMember>, 'guildId'>>): Promise<SetBulkResult<GuildMember>> {
        const transaction = this.#transaction;
        const targetUserIds = new Set(members.map(r => r.userId));
        const oldUsers = await this.#model.GuildMember.findAll({
            where: { guildId },
            transaction
        });
        const oldUserMap = new Map(oldUsers.map(r => [r.userId, r]));
        const writtenUsers = await this.#bulkPartialUpsert(
            this.#model.GuildMember,
            ['avatar', 'displayName', 'timedOutUntil'],
            members.filter(r => {
                const old = oldUserMap.get(r.userId);
                return old === undefined
                    || r.avatar !== undefined && old.avatar !== r.avatar
                    || r.displayName !== undefined && old.displayName !== r.displayName
                    || r.timedOutUntil !== undefined && old.timedOutUntil?.epochMilliseconds !== r.timedOutUntil?.epochMilliseconds;
            }).map(r => ({ ...r, guildId })),
            {
                transaction,
                returning: true
            }
        );
        const deletedUserIds = oldUsers.filter(r => !targetUserIds.has(r.userId)).map(r => r.userId);
        for (const chunk of chunks(deletedUserIds, 10_000)) {
            await this.#model.GuildMember.destroy({
                where: { guildId, userId: chunk },
                transaction
            });
        }
        const writtenUserMap = new Map(writtenUsers.map(r => [r.userId, r]));
        return new Set([...deletedUserIds, ...writtenUserMap.keys()])
            .values()
            .map(id => ({
                old: oldUserMap.get(id)?.get({ plain: true }),
                new: writtenUserMap.get(id)?.get({ plain: true })
            }))
            .toArray();
    }

    public async upsertMembers(guildId: bigint, members: Array<Omit<CreationAttributes<GuildMember>, 'guildId'>>): Promise<UpsertBulkResult<GuildMember>> {
        const transaction = this.#transaction;
        const oldUsers = await this.#model.GuildMember.findAll({
            where: { guildId },
            transaction
        });
        const oldUserMap = new Map(oldUsers.map(r => [r.userId, r]));
        const writtenUsers = await this.#bulkPartialUpsert(
            this.#model.GuildMember,
            ['avatar', 'displayName', 'timedOutUntil'],
            members.filter(r => {
                const old = oldUserMap.get(r.userId);
                return old === undefined
                    || r.avatar !== undefined && old.avatar !== r.avatar
                    || r.displayName !== undefined && old.displayName !== r.displayName
                    || r.timedOutUntil !== undefined && old.timedOutUntil?.epochMilliseconds !== r.timedOutUntil?.epochMilliseconds;
            }).map(r => ({ ...r, guildId })),
            {
                transaction,
                returning: true
            }
        );
        const writtenUserMap = new Map(writtenUsers.map(r => [r.userId, r]));
        return writtenUserMap.entries().map(x => ({
            old: oldUserMap.get(x[0])?.get({ plain: true }),
            new: x[1].get({ plain: true })
        })).toArray();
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

        const userIds = [...new Set(members.map(m => m.userId))];
        const toDelete = {
            where: {
                guildId,
                userId: userIds,
                [Op.not]: members.some(m => m.roleIds.length > 0) ? {
                    [Op.or]: members.flatMap(m => m.roleIds.map(roleId => ({ roleId, userId: m.userId })))
                } : undefined
            },
            transaction: this.#transaction
        };
        const deleted = await this.#model.GuildMemberRole.findAll(toDelete);
        await this.#model.GuildMemberRole.destroy(toDelete);
        const created = await this.#model.GuildMemberRole.bulkCreate(
            members.flatMap(m => m.roleIds.map(roleId => ({ roleId, guildId, userId: m.userId }))),
            {
                ignoreDuplicates: true,
                returning: true,
                transaction: this.#transaction
            }
        );

        const results = new Map<bigint, SetMemberRolesResult>();
        for (const { userId, roleId } of deleted) {
            results
                .getOrInsertComputed(userId, userId => ({ userId, addedRoles: [], removedRoles: [], unchangedRoles: [] }))
                .removedRoles.push(roleId);
        }
        for (const { userId, roleId } of created) {
            results
                .getOrInsertComputed(userId, userId => ({ userId, addedRoles: [], removedRoles: [], unchangedRoles: [] }))
                .addedRoles.push(roleId);
        }
        for (const { userId, roleIds } of members) {
            results.get(userId)?.unchangedRoles.push(...roleIds.filter(r => !created.some(x => x.roleId === r)));
        }
        return results.values().toArray();
    }
};

function* chunks<T>(source: T[], chunkSize: number): Generator<T[], void, void> {
    for (let i = 0; i < source.length; i += chunkSize)
        yield source.slice(i, i + chunkSize);
}
