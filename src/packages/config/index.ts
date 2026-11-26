import { watch as fsWatch } from 'node:fs';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { Configuration } from './types.js';

export * from './types.js';

export const configPath = fileURLToPath(import.meta.resolve('../../../../config.json'));

let $current: Configuration = await getConfig();
export const config: ConfigurationRoot = Object.create(
    $current,
    {
        current: {
            get: function current() {
                return $current;
            }
        },
        refresh: {
            value: refresh
        },
        watch: {
            value: watchConfig
        }
    }
);

export interface ConfigurationRoot extends Configuration {
    get current(): Configuration;
    refresh(): Promise<void>;
    watch(handler?: (config: Configuration) => Awaitable<void>): Disposable;
}

async function refresh(): Promise<void> {
    Object.setPrototypeOf(config, $current = await getConfig());
}

function watchConfig(handler?: (config: Configuration) => Awaitable<void>): Disposable {
    const handle = fsWatch(configPath, fafo(async () => {
        await config.refresh();
        handler?.(config);
    }));
    return {
        [Symbol.dispose]() {
            handle.close();
        }
    };
}

async function getConfig(): Promise<Configuration> {
    const json = JSON.parse(await fs.readFile(configPath, { encoding: 'utf8' }));
    return Configuration.parse(json);
}

function fafo(fn: () => Awaitable<void>): () => void {
    return () => {
        try {
            Promise.resolve(fn()).catch(() => { });
        } catch {
            // NO-OP
        }
    };
}
