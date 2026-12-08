import type { MasterWorker } from './MasterWorker.js';

export interface MasterOptions {
    readonly worker: MasterWorker;
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export type MasterIPCContract = {

}
