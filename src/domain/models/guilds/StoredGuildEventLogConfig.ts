import type { StoredGuildEventLogType } from './StoredGuildEventLogType.js';

export interface StoredGuildEventLogConfig {
    readonly events: { readonly [P in Exclude<StoredGuildEventLogType, `role:${string}`>]?: string | undefined; };
    readonly roles: { readonly [roleId: string]: string | undefined; };
}
