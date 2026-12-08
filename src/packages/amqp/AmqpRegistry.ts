import type EventEmitter from 'node:events';

import { whenAborted } from '@blargbot/util';

export class AmqpRegistry<Model extends EventEmitter> {
    readonly #handlers = new Set<{ handler: (model: Model, signal: AbortSignal) => Awaitable<void>; signal: AbortSignal; }>();
    #state?: { model: Model; signal: AbortSignal; };

    public async wait(signal?: AbortSignal): Promise<{ model: Model; signal: AbortSignal; }> {
        while (this.#state === undefined) {
            const pending = Promise.withResolvers<void>();
            using _aborted = whenAborted(signal, pending.reject);
            using _ = this.register(() => pending.resolve());
            await pending.promise;
        }
        return { ...this.#state };
    }

    public register(handler: (model: Model, signal: AbortSignal) => Awaitable<void>): Disposable {
        using scope = new DisposableStack();
        const controller = new AbortController();
        scope.defer(() => controller.abort(new Error('Registration was disposed.')));
        const ref = { handler, signal: controller.signal };
        this.#handlers.add(ref);
        scope.defer(() => this.#handlers.delete(ref));

        const state = this.#state;
        if (state !== undefined) {
            void Promise.try(handler, state.model, AbortSignal.any([state.signal, controller.signal]))
                .catch(err => state.model.emit('error', err));
        }

        return scope.move();
    }

    public async emit(model: Model, signal: AbortSignal): Promise<void> {
        if (signal.aborted)
            return;
        const state = { model, signal };
        this.#state = state;
        whenAborted(signal, () => {
            if (this.#state === state)
                this.#state = undefined;
        });
        for (const x of [...this.#handlers]) {
            try {
                await x.handler(model, AbortSignal.any([signal, x.signal]));
            } catch (error) {
                model.emit('error', error);
            }
        }
    }
}
