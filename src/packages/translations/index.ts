import type { AmqpConnection, AmqpPublisher } from '@blargbot/amqp';
import { CrowdinTranslationSource } from '@blargbot/crowdin';
import type { IFormatStringCompilerMiddleware, IFormatter, IFormatterMiddleware, IValueResolverTransform } from '@blargbot/formatting';
import { CacheMiddleware, FormatStringCompiler, Formatter, transformers as globalTransformers, TranslationMiddleware } from '@blargbot/formatting';
import type { Logger } from '@blargbot/logger';

export interface TranslatorOptions {
    fetch: typeof fetch;
    logger: Logger;
    amqp: AmqpConnection;
    distribution?: string;
    middleware?: Iterable<IFormatterMiddleware>;
    compiler?: Iterable<IFormatStringCompilerMiddleware>;
    transformers?: Record<string, IValueResolverTransform>;
}

export class Translator implements AsyncDisposable {
    readonly #crowdin: CrowdinTranslationSource;
    readonly #formatCompiler: FormatStringCompiler;
    readonly #middleware: IFormatterMiddleware[];
    readonly #formatters = new Map<string, Formatter>();
    readonly #publisher: AmqpPublisher;
    readonly #stack = new AsyncDisposableStack();

    public constructor(options: TranslatorOptions) {
        const { amqp, fetch, logger, distribution, compiler = [], transformers, middleware = [] } = options;
        this.#crowdin = this.#stack.use(new CrowdinTranslationSource(distribution ?? 'a713aad8fe135bf923f9587yoka', fetch));
        this.#middleware = [
            {
                handle: (_, next, string) => {
                    this.#checkDisposed();
                    return next(string);
                }
            },
            ...middleware,
            new TranslationMiddleware(
                this.#crowdin,
                (...args) => logger.error(...args)
            )
        ];
        this.#formatCompiler = new FormatStringCompiler({
            middleware: [...compiler, new CacheMiddleware()],
            transformers: {
                ...globalTransformers,
                ...transformers
            }
        });

        this.#publisher = this.#stack.use(amqp.createPublisher({
            exchanges: [{ exchange: 'translation-events', type: 'fanout', durable: true }]
        }));

        this.#stack.use(amqp.createConsumer({
            exchanges: [{ exchange: 'translation-events', type: 'fanout', durable: true }],
            queueOptions: { exclusive: true, autoDelete: true },
            queueBindings: [{ exchange: 'translation-events' }]
        }, async message => {
            switch (message.type) {
                case 'reload':
                    await this.#crowdin.load();
                    break;
            }
        }));
    }

    #checkDisposed(): void {
        if (this.#stack.disposed)
            throw new Error('Cannot access a disposed object.');
    }

    public async [Symbol.asyncDispose](): Promise<void> {
        await this.#stack.disposeAsync();
    }

    public async reload(): Promise<void> {
        this.#checkDisposed();
        await this.#publisher.send(new Uint8Array(0), {
            exchange: 'translation-events',
            type: 'reload'
        });
    }

    public getLocale(language: string): IFormatter {
        this.#checkDisposed();
        return this.#formatters.getOrInsertComputed(language, l => new Formatter(
            new Intl.Locale(l),
            this.#middleware,
            this.#formatCompiler
        ));
    }
}
