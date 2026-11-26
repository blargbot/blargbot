import type { CassandraConfiguration } from '@blargbot/config';
import type { Logger } from '@blargbot/logger';
import type { ArrayOrObject, QueryOptions, types } from 'cassandra-driver';
import { auth, Client } from 'cassandra-driver';

export class Cassandra implements AsyncDisposable {
    #disposed = false;
    readonly #client: Client;
    readonly #logger: Logger;

    public constructor(options: CassandraConfiguration, logger: Logger) {
        this.#client = new Client({
            localDataCenter: 'datacenter1',
            contactPoints: [...options.contactPoints],
            keyspace: options.keyspace,
            authProvider: new auth.PlainTextAuthProvider(
                options.username,
                options.password
            )
        });
        this.#logger = logger;
    }

    #throwIfDisposed(): void {
        if (this.#disposed) {
            const error = new Error('Cassandra has been disposed');
            Error.captureStackTrace(error, this.#throwIfDisposed);
            throw error;
        }
    }

    public async execute(query: string, params?: ArrayOrObject, options?: QueryOptions): Promise<types.ResultSet> {
        this.#throwIfDisposed();
        return await this.#client.execute(query, params, options);
    }

    public async connect(): Promise<void> {
        this.#throwIfDisposed();
        this.#logger.debug('Connecting to Cassandra');
        try {
            await this.#client.connect();
        } catch (error) {
            this.#logger.error('Failed to connect to Cassandra', error);
            throw error;
        }
        this.#logger.init('Connected to Cassandra');
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        if (this.#disposed)
            return;

        this.#disposed = true;
        await this.#client.shutdown();
    }
}
