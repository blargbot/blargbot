import type { PostgresConfiguration } from '@blargbot/config';
import type { Logger } from '@blargbot/logger';
import type { Model, ModelAttributes, ModelStatic, Transaction } from 'sequelize';
import { Sequelize } from 'sequelize';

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
            this.#logger.error('Failed to connect to Postgres', fixError(error));
            throw error;
        }
        this.#logger.debug('Loading Postgres models');
        try {
            await this.#loadModels();
        } catch (error) {
            this.#logger.error('Failed to load Postgres models', fixError(error));
            throw error;
        }
        this.#logger.init('Connected to Postgres');
    }

    async #loadModels(): Promise<void> {
        this.#throwIfDisposed();
        await this.#client.sync();
    }
}

function fixError(error: unknown): unknown {
    const prefix = 'Error\n';
    if (!(error instanceof Error))
        return error;

    if (error.stack?.startsWith(prefix) !== true)
        return error;

    error.stack = `${error.name}: ${error.message}\n${error.stack.slice(prefix.length)}`;

    return error;
}
