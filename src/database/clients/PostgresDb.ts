import type { PostgresConfiguration } from '@blargbot/config';
import type { Logger } from '@blargbot/logger';
import type { Model, ModelAttributes, ModelStatic, QueryInterface, Transaction } from 'sequelize';
import { Sequelize } from 'sequelize';

export class PostgresDb implements AsyncDisposable {
    #disposed = false;
    readonly #client: Sequelize;
    readonly #escape: QueryInterface['escape'];
    readonly #logger: Logger;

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
        const qi = this.#client.getQueryInterface().queryGenerator as QueryInterface;
        this.#escape = qi.escape.bind(qi);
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

    public async transaction(): Promise<Transaction> {
        this.#throwIfDisposed();
        return await this.#client.transaction();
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

    public escape(value: string): string {
        this.#throwIfDisposed();
        return this.#escape(value).slice(1, -1);
    }

    async #loadModels(): Promise<void> {
        this.#throwIfDisposed();
        for (const model of Object.values(this.#client.models)) {
            this.#throwIfDisposed();
            await model.sync();
        }
    }
}
