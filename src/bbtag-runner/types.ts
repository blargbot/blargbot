import type { BBTagContext } from '@blargbot/bbtag-engine';
import type { FlagDefinition } from '@blargbot/domain';
import type { Timer } from '@blargbot/util';

import type { RuntimeLimit } from './bbtagLimits/RuntimeLimit.js';
import type { SubtagCallStack } from './bbtagLimits/SubtagCallStack.js';

export type BBTagFlagDefinition = Pick<FlagDefinition<unknown>, 'flag' | 'word'>;
export interface BBTagContextMetadata {
    dbCommitted: number;
    subtagCount: number;
    readonly flags: readonly BBTagFlagDefinition[];
    readonly invocations: Map<string, number[]>;
    readonly execTimer: Timer;
    readonly dbTimer: Timer;
    readonly limit: RuntimeLimit;
    readonly callStack: SubtagCallStack;
    readonly context: BBTagContext;
}
