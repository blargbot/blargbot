import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { AmqpConnection } from '@blargbot/amqp';
import type { ConfigurationRoot } from '@blargbot/config';
import { config } from '@blargbot/config';
import type { Logger } from '@blargbot/logger';
import { createLogger } from '@blargbot/logger';
import { createId, waitForAbort, whenAborted } from '@blargbot/util';

export { Codec } from '@blargbot/codec';

if (config.general.isProd !== true)
    await import('why-is-node-running');

export type * from '@blargbot/config';
export type { Logger };

export interface AppOptions {
    readonly meta?: ImportMeta;
    readonly name?: string;
    readonly workerId?: string;
    readonly signal?: AbortSignal;
}

export interface App extends AsyncDisposable {
    readonly name: string;
    readonly signal: AbortSignal;
    readonly logger: Logger;
    readonly config: ConfigurationRoot;
    readonly instanceId: string;
    readonly amqp: AmqpConnection;
    waitForExit(killProcess?: boolean): Promise<void>;
    ready(): Promise<void>;
}

const trimAppName = /-(?:service|app|runner)$/i;
export function createApp(options: AppOptions = {}): App {
    const appName = options.name ?? getPackageName(
        options.meta === undefined
            ? getCallerFile(createApp)
            : fileURLToPath(options.meta.url)
    );
    if (appName === undefined)
        throw new Error('Unable to determine the name of the app.');

    Error.stackTraceLimit = 100;
    const controller = new AbortController();
    whenAborted(options.signal, r => controller.abort(r));
    const processAbort = listenToProcesAbort(controller, ['SIGTERM', 'SIGINT', 'SIGBREAK']);

    const instanceId = createId();
    const logger = createLogger(config, getLoggerName(appName, options.workerId, instanceId));
    logger.setGlobal();
    whenAborted(controller.signal, reason => logger.fatal(reason));

    logger.init('App initializing');

    const amqp = new AmqpConnection(config.amqp);
    amqp.catch(error => logger.error('Error from AMQP', error));
    amqp.raw.on('connection', () => logger.info('AMQP connected'));

    const ready = Promise.allSettled([
        amqp.raw.onConnect()
    ]).then(results => {
        const failed = results.filter(x => x.status === 'rejected').map(x => x.reason as unknown);
        switch (failed.length) {
            case 0: break;
            case 1: throw failed[0];
            default: throw new AggregateError(failed);
        }
    });
    ready.catch(() => { });
    let readyLogged;

    return {
        name: appName,
        config,
        logger,
        signal: controller.signal,
        instanceId,
        amqp,
        async waitForExit(killProcess = true) {
            await waitForAbort(controller.signal).then(() => { }, () => { });
            if (killProcess)
                scheduleProcessAbort();
        },
        async ready() {
            await (readyLogged ??= ready.then(() => logger.init('App started')));
        },
        async [Symbol.asyncDispose]() {
            using _0 = processAbort;
            await using _1 = amqp;
            controller.abort(new Error('Shutdown requested (App disposed)'));
        }
    };
}

let killScheduled = false;
export function scheduleProcessAbort(gracePeriodMs = 10_000): void {
    if (killScheduled)
        return;
    killScheduled = true;
    void scheduleProcessAbortAsync(gracePeriodMs).catch(() => { });
}

async function scheduleProcessAbortAsync(gracePeriodMs: number): Promise<void> {
    await new Promise(resolve => setTimeout(resolve, gracePeriodMs).unref());
    const { default: whyIsNodeRunning } = await import('why-is-node-running');
    try {
        whyIsNodeRunning();
    } catch {
        // NO-OP
    }
    // eslint-disable-next-line no-console
    console.error('Active resources:', process.getActiveResourcesInfo());
    await new Promise(resolve => setTimeout(resolve, 100).unref());
    process.kill(process.pid, 'SIGKILL');
    if ('reallyExit' in process && typeof process.reallyExit === 'function')
        (process.reallyExit as (code: number) => never)(1);
    process.abort();
}

function getCallerFile(fn: (...args: never) => unknown): string | undefined {
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const original = Error.prepareStackTrace;
    try {
        Error.prepareStackTrace = (_err, stack) => stack;
        const holder = {} as { stack: unknown; };
        Error.captureStackTrace(holder, fn); // omit fn and everything above it
        const frame = (holder.stack as NodeJS.CallSite[]).at(0);
        const file = frame?.getFileName();
        if (typeof file !== 'string') return undefined;
        return file.startsWith('file://') ? fileURLToPath(file) : file;
    } finally {
        Error.prepareStackTrace = original;
    }
}

const nameCache = new Map<string, string | undefined>();
function getPackageName(filePath: string | undefined): string | undefined {
    if (filePath === undefined)
        return undefined;

    let dir = path.dirname(filePath);
    const visited: string[] = [];

    while (true) {
        if (nameCache.has(dir)) {
            const cached = nameCache.get(dir);
            visited.forEach((d) => nameCache.set(d, cached));
            return cached;
        }
        visited.push(dir);

        const pkgPath = path.join(dir, 'package.json');
        if (existsSync(pkgPath)) {
            try {
                const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
                if (typeof pkg === 'object' && pkg !== null && 'name' in pkg && typeof pkg.name === 'string') {
                    const name = pkg.name;
                    visited.forEach((d) => nameCache.set(d, name));
                    return pkg.name;
                }
            } catch {
                /* malformed package.json, keep walking */
            }
        }

        const parent = path.dirname(dir);
        if (parent === dir) {
            visited.forEach((d) => nameCache.set(d, undefined));
            return undefined;
        }
        dir = parent;
    }
}

function getLoggerName(appName: string, workerId: string | undefined, instanceId: string): string {
    let loggerName = appName;
    for (; ;) {
        const trimmed = loggerName.replace(trimAppName, '');
        if (trimmed === loggerName)
            break;
        loggerName = trimmed;
    }
    if (workerId !== undefined)
        loggerName += `(${workerId})`;
    return `[${instanceId}]${loggerName.replace(/^@.*?\//, '')}`;
}

function listenToProcesAbort(controller: AbortController, signals: NodeJS.Signals[]): Disposable {
    const abortHandlers = signals.map(signal => [signal, () => {
        using _ = handle;
        controller.abort(new Error(`Shutdown requested (${signal})`));
    }] as const);
    for (const [signal, handler] of abortHandlers)
        process.on(signal, handler);

    let disposed = false;
    const handle = {
        [Symbol.dispose]() {
            if (disposed)
                return;
            disposed = true;
            for (const [signal, handler] of abortHandlers)
                process.off(signal, handler);
        }
    };
    return handle;
}
