import { sleep, whenAborted } from '@blargbot/util';
import type { Channel, ChannelModel, ChannelOptions, ConfirmChannel, Options, RecoveringChannelModel, RecoveryOptions, SocketOptions } from 'amqplib';
import { connect } from 'amqplib';

import { AmqpRegistry } from './AmqpRegistry.js';

export interface AmqpConnectOptions extends SocketOptions {
    recovery?: AmqpRecoveryOptions;
}
export interface AmqpRecoveryOptions extends Omit<RecoveryOptions, 'setup' | 'waitForConnect'> {
}

export type {
    ChannelModel as AmqpConnection,
    ConfirmChannel as AmqpRawConfirmChannel,
    Channel as AmqpRawChannel,
    Options as AmqpOptions,
    Replies as AmqpReplies
} from 'amqplib';

export class Amqp {
    readonly #url: string | Options.Connect;
    readonly #options: SocketOptions & { recovery: RecoveryOptions; };
    readonly #onConnected = new AmqpRegistry<ChannelModel>();
    readonly #onStarting = new AmqpRegistry<RecoveringChannelModel>();
    #connecting?: Promise<AsyncDisposable>;

    public constructor(url: string | Options.Connect, options?: AmqpConnectOptions) {
        this.#url = url;
        const { recovery, ...rest } = options ?? {};
        this.#options = {
            ...rest,
            recovery: {
                ...recovery,
                waitForConnect: false,
                setup: async (model: ChannelModel) => {
                    const lifetime = new AbortController();
                    model.on('close', cause => lifetime.abort(new Error('The AMQP connection closed.', { cause })));
                    await this.#onConnected.emit(model, lifetime.signal);
                }
            }
        };
    }

    public createChannel(options?: ChannelOptions): $AmqpChannel {
        return new AmqpChannel(this, 'Channel', options);
    }

    public createConfirmChannel(options?: ChannelOptions): $AmqpConfirmChannel {
        return new AmqpChannel(this, 'ConfirmChannel', options);
    }

    public onConnected(handler: (model: ChannelModel, signal: AbortSignal) => Awaitable<void>): Disposable {
        return this.#onConnected.register(handler);
    }

    public onStarting(handler: (connection: RecoveringChannelModel, signal: AbortSignal) => void): Disposable {
        return this.#onStarting.register(handler);
    }

    public connect(): Promise<AsyncDisposable> {
        return this.#connecting ??= this.#connect();
    }

    async #connect(): Promise<AsyncDisposable> {
        await using scope = new AsyncDisposableStack();
        const lifetime = new AbortController();
        lifetime.signal.addEventListener('abort', () => this.#connecting = undefined);
        scope.defer(() => lifetime.abort(new Error('Connection was disposed.')));
        const connection = await connect(this.#url, this.#options);
        scope.defer(async () => {
            lifetime.abort(new Error('Connection was disposed.'));
            await connection.close().catch(() => { });
        });
        connection.on('reconnect-failed', cause => lifetime.abort(new Error('Connection failed.', { cause })));

        await this.#onStarting.emit(connection, lifetime.signal);
        await connection.waitForConnect();

        return scope.move();
    }
}

type ChannelType<T extends 'Channel' | 'ConfirmChannel'> =
    | (T extends 'Channel' ? Channel : never)
    | (T extends 'ConfirmChannel' ? ConfirmChannel : never)

interface $AmqpChannel extends AmqpChannel<'Channel'> { }
interface $AmqpConfirmChannel extends AmqpChannel<'ConfirmChannel'> { }
export { $AmqpChannel as AmqpChannel, $AmqpConfirmChannel as AmqpConfirmChannel };
class AmqpChannel<T extends 'Channel' | 'ConfirmChannel'> implements Disposable {
    readonly #handle: Disposable;
    readonly #onConnected = new AmqpRegistry<Channel>();
    readonly #controller = new AbortController();
    readonly #type: T;
    readonly #options: ChannelOptions | undefined;

    public constructor(amqp: Amqp, type: T, options?: ChannelOptions) {
        this.#type = type;
        this.#options = options;
        this.#handle = amqp.onConnected(this.#connect.bind(this));
    }

    public [Symbol.dispose](): void {
        if (this.#controller.signal.aborted)
            return;

        this.#controller.abort(new Error('Channel was disposed.'));
        this.#handle[Symbol.dispose]();
    }

    public onConnected(handler: (model: ChannelType<T>, signal: AbortSignal) => Awaitable<void>): Disposable {
        return this.#onConnected.register(handler as (model: Channel, signal: AbortSignal) => Awaitable<void>);
    }

    async #connect(model: ChannelModel, signal: AbortSignal): Promise<void> {
        if (this.#controller.signal.aborted)
            return;

        const channel = await model[`create${this.#type}`](this.#options) as ChannelType<T>;
        const controller = new AbortController();
        const disposed = whenAborted(this.#controller.signal, reason => controller.abort(reason));
        const cancelled = whenAborted(signal, reason => controller.abort(reason));
        let ready = false;
        channel.on('close', () => {
            controller.abort(new Error('Channel closed.'));
            if (ready && !signal.aborted) // Channel closed but the connection didnt, try again
                this.#tryRecreateChannel(model, signal).catch(() => { });
        });
        whenAborted(controller.signal, () => {
            disposed[Symbol.dispose]();
            cancelled[Symbol.dispose]();
            void channel.close().catch(() => { });
        });

        try {
            await this.#onConnected.emit(channel, controller.signal);
            ready = true;
        } catch (error) {
            controller.abort(error);
            throw error;
        }
    }

    async #tryRecreateChannel(model: ChannelModel, signal: AbortSignal): Promise<void> {
        let lastError: unknown;
        for (let attempt = 0; attempt < 10; attempt++) {
            await sleep(Math.min(1000 * 2 ** attempt, 15_000), signal);
            signal.throwIfAborted();
            try {
                await this.#connect(model, signal);
                return;
            } catch (error) {
                lastError = error;
            }
        }
        model.emit('error', new Error('Unable to recreate the channel.', { cause: lastError }));
    }
}
