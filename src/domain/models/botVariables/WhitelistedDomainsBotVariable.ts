import type { BaseBotVariable } from './BaseBotVariable.js';

export interface WhitelistedDomainsBotVariable extends BaseBotVariable<'whitelistedDomains'> {
    readonly version?: number;
    readonly values: { readonly [domain: string]: boolean; };
}
