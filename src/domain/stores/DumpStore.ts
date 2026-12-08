import type { Dump } from '../models/Dump.js';

export interface DumpStore {
    add(dump: Dump): Promise<void>;
    get(id: string): Promise<Dump | undefined>;
}
