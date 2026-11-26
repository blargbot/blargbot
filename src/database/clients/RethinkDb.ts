import type { RethinkConfiguration } from '@blargbot/config';
import type { Logger } from '@blargbot/logger';
import r from 'rethinkdb';

export class RethinkDb implements AsyncDisposable {
    #disposed = false;
    #connection?: Promise<r.Connection>;
    readonly #options: RethinkConfiguration;
    readonly #logger: Logger;

    public constructor(options: RethinkConfiguration, logger: Logger) {
        this.#options = options;
        this.#logger = logger;
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        if (this.#disposed)
            return;
        this.#disposed = true;
        if (this.#connection === undefined)
            return;

        try {
            await (await this.#connection).close();
        } catch {
            // NO-OP
        }
    }

    public async query<T>(query: r.Query<T>): Promise<T>
    public async query<T>(query: r.Query<T | undefined>): Promise<T | undefined>
    public async query<T>(query: r.Query<T | undefined>): Promise<T | undefined> {
        return await query(r).run(await this.#getConnection());
    }

    public async queryAll<T>(query: r.Query<r.Cursor<T>>): Promise<T[]> {
        const stream = this.stream<T>(query);
        const result = [];
        for await (const item of stream)
            result.push(item);
        return result;
    }

    public async * stream<T>(query: r.Query<r.Cursor<T>>): AsyncGenerator<T, void, void> {
        const cursor = await this.query(query);
        while (true) {
            try {
                yield await cursor.next();
            } catch (err: unknown) {
                if (err instanceof Error && err.name === 'ReqlDriverError' && err.message === 'No more rows in the cursor.')
                    break;
                throw err;
            }
        }
    }

    public async connect(): Promise<void> {
        await this.#getConnection();
    }

    #getConnection(): Promise<r.Connection> {
        if (this.#disposed)
            throw new Error('RethinkDb has been disposed');
        return this.#connection ??= this.#connect();
    }

    async #connect(): Promise<r.Connection> {
        try {
            this.#logger.debug('Connecting to RethinkDB');
            const connection = await r.connect({
                timeout: 10000,
                ...this.#options
            });
            this.#logger.init('Connected to RethinkDB');
            connection.on('close', () => {
                if (!this.#disposed)
                    this.#logger.error('Disconnected from RethinkDB');
                this.#connection = undefined;
            });
            return connection;
        } catch (err: unknown) {
            this.#connection = undefined;
            this.#logger.error('Failed to connect to RethinkDB', err);
            throw err;
        }
    }

    public epochTime(time: number): r.Expression<r.Time> {
        return r.epochTime(time);
    }

    public updateExpr<T>(value: T): T {
        return hackySanitize(value, false);
    }

    public addExpr<T>(value: T): T {
        return hackySanitize(value, true);
    }

    public setExpr(value?: undefined): r.Expression<undefined>
    public setExpr<T>(value: T): r.Expression<T>
    public setExpr<T>(value?: T): r.Expression<T | undefined> {
        if (value === undefined)
            return r.literal();
        return r.literal(this.addExpr(value));
    }

    public expr<T>(value: T): r.Expression<T> {
        return r.expr(value);
    }

    public branchExpr<T>(
        context: r.Expression<T>,
        test: (context: r.Expression<T>) => r.Expression<boolean>,
        ifTrue: (context: r.Expression<T>) => r.Expression<T>,
        ifFalse?: (context: r.Expression<T>) => r.Expression<T>
    ): r.Expression<T>;
    public branchExpr<TContext, TResult>(
        context: r.Expression<TContext>,
        test: (context: r.Expression<TContext>) => r.Expression<boolean>,
        ifTrue: (context: r.Expression<TContext>) => r.Expression<TResult>,
        ifFalse: (context: r.Expression<TContext>) => r.Expression<TResult>
    ): r.Expression<TResult>;
    public branchExpr<T>(
        context: r.Expression<T>,
        test: (context: r.Expression<T>) => r.Expression<boolean>,
        ifTrue: (context: r.Expression<T>) => r.Expression<T>,
        ifFalse: (context: r.Expression<T>) => r.Expression<T> = ctx => ctx
    ): r.Expression<T> {
        return r.branch(test(context), ifTrue(context), ifFalse(context));
    }
}

function hackySanitize<T>(value: T, removeUndef: boolean): T;
function hackySanitize(value: unknown, removeUndef: boolean): unknown {
    switch (typeof value) {
        case 'undefined':
            return r.literal();
        case 'string':
        case 'bigint':
        case 'boolean':
        case 'function':
        case 'number':
        case 'symbol':
            return value;
        case 'object':
            if (value === null)
                return value;
            if (Array.isArray(value)) {
                return value.filter(v => v !== undefined)
                    .map(v => hackySanitize(v, removeUndef));
            }
            if (value instanceof Date)
                return value;
            return Object.fromEntries(
                Object.entries(value as Record<PropertyKey, unknown>)
                    .filter(([, e]) => !removeUndef || e !== undefined)
                    .map(([k, e]) => [k, hackySanitize(e, removeUndef)])
            );
    }

}
