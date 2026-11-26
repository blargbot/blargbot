import type { AmqpChannel, SendOptions } from '@blargbot/amqp';
import type { DomainWhitelistChannel, SyncDomainWhitelistNotification } from '@blargbot/domain-whitelist-amqp';
import { getDomainWhitelistChannel } from '@blargbot/domain-whitelist-amqp';

export interface DomainWhitelistClient extends Iterable<string> {
    refresh(): Promise<void>;
    allow(domains: string[], options?: SendOptions): Promise<void>;
    deny(domains: string[], options?: SendOptions): Promise<void>;
    watch(): Promise<AsyncDisposable>;
    has(domain: string): boolean;
}
// eslint-disable-next-line @typescript-eslint/naming-convention, no-useless-assignment
export const DomainWhitelistClient = class implements DomainWhitelistClient {
    readonly #channel: DomainWhitelistChannel;
    #watch?: Promise<AsyncDisposable>;
    #version?: number;
    #allow = new Set<string>();

    public constructor(channel: AmqpChannel) {
        this.#channel = getDomainWhitelistChannel(channel);
    }

    public async refresh(): Promise<void> {
        const data = await this.#channel.get(undefined);
        this.#update(data);
    }

    public async allow(domains: string[], options?: SendOptions): Promise<void> {
        await this.#channel.allow(domains, options);
    }

    public async deny(domains: string[], options?: SendOptions): Promise<void> {
        await this.#channel.deny(domains, options);
    }

    public watch(): Promise<AsyncDisposable> {
        return this.#watch ??= this.#watchCore();
    }

    async #watchCore(): Promise<AsyncDisposable> {
        const handle = await this.#channel.watch(x => this.#update(x));
        return {
            [Symbol.asyncDispose]: () => {
                this.#watch = undefined;
                return handle[Symbol.asyncDispose]();
            }
        };
    }

    public has(domain: string): boolean {
        return this.#allow.has(domain);
    }

    public *[Symbol.iterator](): Generator<string> {
        yield* this.#allow;
    }

    #update(data: SyncDomainWhitelistNotification): void {
        if (this.#version !== undefined && data.version < this.#version)
            return;

        this.#version = data.version;
        this.#allow = new Set(data.domains);
    }
};
