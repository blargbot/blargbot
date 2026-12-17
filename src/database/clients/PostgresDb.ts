import type { PostgresConfiguration } from '@blargbot/config';
import type { Logger } from '@blargbot/logger';
import type { Model, ModelAttributes, ModelStatic, Transaction } from 'sequelize';
import { BaseError, Sequelize } from 'sequelize';

export class PostgresDb implements AsyncDisposable {
    #disposed = false;
    readonly #client: Sequelize;
    readonly #logger: Logger;

    public get sequelize(): Sequelize {
        this.#throwIfDisposed();
        return this.#client;
    }

    public constructor(
        options: PostgresConfiguration,
        logger: Logger
    ) {
        this.#client = new Sequelize(
            options.database,
            options.user,
            options.pass,
            {
                ...options.sequelize,
                dialect: 'postgres',
                logging: logger.database
            }
        );
        const query = this.#client.query.bind(this.#client);
        this.#client.query = async function queryWrapper(...args: Parameters<typeof query>) {
            try {
                return await query(...args) as never;
            } catch (error) {
                throw fixError(error);
            }
        };
        this.#logger = logger;
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        if (this.#disposed)
            return;
        this.#disposed = true;

        try {
            await this.#client.close();
        } catch {
            // NO-OP;
        }
    }

    #throwIfDisposed(): void {
        if (this.#disposed) {
            const error = new Error('Postgres has been disposed');
            Error.captureStackTrace(error, this.#throwIfDisposed);
            throw error;
        }
    }

    public defineModel<T extends object>(name: string, attributes: ModelAttributes<Model<T>>): ModelStatic<Model<T>> {
        this.#throwIfDisposed();
        return this.#client.define<Model<T>>(name, attributes);
    }

    public async transaction(): Promise<Transaction & AsyncDisposable> {
        this.#throwIfDisposed();
        return Object.assign(
            await this.#client.transaction(),
            {
                async [Symbol.asyncDispose](this: Transaction) {
                    if (!(this as Transaction & { finished: boolean; }).finished)
                        await this.rollback();
                }
            }
        );
    }

    public async connect(): Promise<void> {
        this.#throwIfDisposed();
        this.#logger.debug('Connecting to Postgres');
        try {
            await this.#client.authenticate();
        } catch (error) {
            this.#logger.error('Failed to connect to Postgres', error);
            throw error;
        }
        this.#logger.debug('Loading Postgres models');
        try {
            await this.#loadModels();
        } catch (error) {
            this.#logger.error('Failed to load Postgres models', error);
            throw error;
        }
        this.#logger.init('Connected to Postgres');
    }

    async #loadModels(): Promise<void> {
        this.#throwIfDisposed();
        await this.#client.sync();
    }
}

interface PgErrorFields {
    code?: string;
    detail?: string;
    constraint?: string;
    table?: string;
    column?: string;
    schema?: string;
}

interface WithDriverError extends BaseError {
    original?: Error & PgErrorFields;
    parent?: Error & PgErrorFields;
    sql?: string;
    parameters?: unknown;
}

function fixError(error: unknown): unknown {
    if (!(error instanceof BaseError)) return error;

    const err = error as WithDriverError;
    const pg = err.original ?? err.parent;
    const frames = (error.stack ?? '').split('\n').slice(1).join('\n');

    const extra = typeof pg === 'object'
        ? ` [code=${pg.code ?? ''} detail=${pg.detail ?? ''} constraint=${pg.constraint ?? ''} table=${pg.table ?? ''}]`
        : '';

    error.stack = `${error.name}: ${error.message}${extra}\n${frames}`;
    if (typeof pg === 'object' && error.cause === undefined)
        error.cause = pg;
    return error;
}
