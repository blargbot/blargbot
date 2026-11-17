import type { IFormattable } from '@blargbot/formatting';

import type { BBTagContextMetadata } from '../types.js';

export interface RuntimeLimitRule {
    check(metadata: BBTagContextMetadata, subtagName: string): Awaitable<void>;
    displayText(subtagName: string): IFormattable<string>;
    state(): JToken;
    load(state: JToken): void;
}
