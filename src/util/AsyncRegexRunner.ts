import { availableParallelism } from 'node:os';
import { types } from 'node:util';
import { Worker } from 'node:worker_threads';

export interface AsyncRegexRunner {
    exec(regex: RegExp, string: string, signal?: AbortSignal): Promise<RegExpExecArray | null>;
    test(regex: RegExp, string: string, signal?: AbortSignal): Promise<boolean>;
    match(regex: RegExp, string: string, signal?: AbortSignal): Promise<RegExpMatchArray | null>;
    search(regex: RegExp, string: string, signal?: AbortSignal): Promise<number>;
    split(regex: RegExp, string: string, limit?: number, signal?: AbortSignal): Promise<string[]>;
    matchAll(regex: RegExp, str: string, signal?: AbortSignal): AsyncIterableIterator<RegExpExecArray, undefined, undefined>;
    replace(regex: RegExp, string: string, replacer: string | ((match: RegExpExecArray) => string), signal?: AbortSignal): Promise<string>;
    replaceAll(regex: RegExp, string: string, replacer: string | ((match: RegExpExecArray) => string), signal?: AbortSignal): Promise<string>;
}

export interface PooledAsyncRegexRunnerOptions {
    readonly poolSize?: number;
    readonly timeout?: Temporal.Duration;
    readonly workerMemoryCap?: number;
}

export class PooledAsyncRegexRunner implements AsyncRegexRunner {
    #disposed = false;
    readonly #poolSize: number;
    readonly #timeout: Temporal.Duration;
    readonly #memoryLimitMb: number | undefined;
    readonly #queue: PendingRequest[] = [];
    readonly #slots = new Set<WorkerSlot>();
    #nextId = 0;

    public constructor(options: PooledAsyncRegexRunnerOptions = {}) {
        const poolSize = options.poolSize ?? Math.max(1, Math.min(4, availableParallelism() - 1));
        if (!Number.isInteger(poolSize) || poolSize < 1)
            throw new RangeError('poolSize must be a positive integer');
        this.#poolSize = poolSize;

        this.#timeout = options.timeout ?? Temporal.Duration.from({ milliseconds: 5_000 });
        if (this.#timeout.sign < 0)
            throw new RangeError('timeout must be a positive duration');

        const cap = options.workerMemoryCap;
        if (cap !== undefined) {
            if (!Number.isFinite(cap) || cap <= 0)
                throw new RangeError('workerMemoryCap must be a positive number of bytes');
            this.#memoryLimitMb = Math.max(16, Math.ceil(cap / (1024 * 1024)));
        }
    }

    #share(regex: RegExp, input: string): SharedPayload {
        return { id: ++this.#nextId, buffer: encodeRegexInput(regex, input) };
    }

    #release(payload: SharedPayload): void {
        for (const slot of this.#slots) {
            if (slot.dead || !slot.payloads.delete(payload.id))
                continue;
            try {
                const control: WorkerControl = { type: 'release', payloadId: payload.id };
                slot.worker.postMessage(control);
            } catch {
                // NO-OP
            }
        }
    }

    async #execute<Kind extends keyof WorkerContracts>(
        kind: Kind,
        regex: RegExp,
        input: string,
        props: Omit<WorkerRequest<Kind>, keyof WorkerRequest>,
        signal?: AbortSignal
    ): Promise<WorkerContracts[Kind]['res']> {
        const lastIndex = toLength(regex.lastIndex);
        const payload = this.#share(regex, input);
        try {
            return await this.#request(kind, payload, lastIndex, props, signal);
        } finally {
            this.#release(payload);
        }
    }

    async #request<Kind extends keyof WorkerContracts>(
        kind: Kind,
        payload: SharedPayload,
        lastIndex: number,
        props: Omit<WorkerRequest<Kind>, keyof WorkerRequest>,
        signal?: AbortSignal
    ): Promise<WorkerContracts[Kind]['res']> {
        const { resolve, reject, promise } = Promise.withResolvers();
        if (this.#disposed)
            throw new Error('PooledAsyncRegexRunner has been disposed');
        signal?.throwIfAborted();

        const id = ++this.#nextId;
        const req: PendingRequest = {
            id,
            message: { id, type: kind, payload, lastIndex, ...props } as WorkerRequest,
            signal,
            resolve,
            reject,
            state: 'queued',
            slot: null,
            timer: null,
            onAbort: null
        };

        if (signal !== undefined) {
            req.onAbort = () => this.#cancel(req, signal.reason);
            signal.addEventListener('abort', req.onAbort, { once: true });
        }

        this.#queue.push(req);
        this.#pump();

        return await promise as WorkerContracts[Kind]['res'];
    }

    #pump(): void {
        while (!this.#disposed && this.#queue.length > 0) {
            let slot = this.#findIdleSlot();
            const req = this.#queue[0];
            if (slot === undefined) {
                if (this.#slots.size >= this.#poolSize)
                    return;
                try {
                    slot = this.#spawn();
                } catch (error) {
                    this.#finish(req, false, error);
                    continue;
                }
            }
            this.#queue.shift();
            this.#dispatch(slot, req);
        }
    }

    #findIdleSlot(): WorkerSlot | undefined {
        for (const slot of this.#slots) {
            if (!slot.dead && slot.current === null)
                return slot;
        }
        return undefined;
    }

    #spawn(): WorkerSlot {
        const worker = createWorker(this.#memoryLimitMb);
        const slot: WorkerSlot = { worker, current: null, ready: false, dead: false, payloads: new Set() };
        worker.on('message', (message: WorkerOutbound) => this.#onMessage(slot, message));
        worker.on('error', (error: unknown) => this.#onWorkerFailure(slot, error));
        worker.on('exit', (code: number) => this.#onWorkerFailure(slot, new Error(`Regex worker exited unexpectedly (code ${code})`)));
        worker.unref();
        this.#slots.add(slot);
        return slot;
    }

    #dispatch(slot: WorkerSlot, req: PendingRequest): void {
        req.state = 'running';
        req.slot = slot;
        slot.current = req;
        slot.payloads.add(req.message.payload.id);
        slot.worker.ref();
        try {
            slot.worker.postMessage(req.message);
        } catch (error) {
            this.#finish(req, false, error);
            slot.worker.unref();
            return;
        }
        if (slot.ready)
            this.#startTimer(req);
    }

    #startTimer(req: PendingRequest): void {
        if (req.signal !== undefined || req.state !== 'running' || req.timer !== null)
            return;
        req.timer = setTimeout(() => {
            this.#cancel(req, new DOMException(`Regex execution exceeded ${this.#timeout.toLocaleString()}`, 'TimeoutError'));
        }, this.#timeout.total({ unit: 'milliseconds', relativeTo: Temporal.Now.zonedDateTimeISO() }));
    }

    #onMessage(slot: WorkerSlot, message: WorkerOutbound): void {
        if (slot.dead)
            return;

        if (message.kind === 'ready') {
            slot.ready = true;
            if (slot.current !== null)
                this.#startTimer(slot.current);
            return;
        }

        const req = slot.current;
        if (req?.id !== message.id)
            return; // stale message

        if (message.kind === 'error') {
            this.#complete(slot, req, false, reviveError(message.error));
            return;
        }

        this.#complete(slot, req, true, message);
    }

    #onWorkerFailure(slot: WorkerSlot, error: unknown): void {
        if (slot.dead)
            return;
        const req = slot.current;
        this.#kill(slot);
        if (req !== null)
            this.#finish(req, false, error);
        this.#pump(); // respawns lazily if work is waiting
    }

    #complete(slot: WorkerSlot, req: PendingRequest, ok: boolean, value: unknown): void {
        this.#finish(req, ok, value);
        slot.worker.unref();
        this.#pump();
    }

    #cancel(req: PendingRequest, reason: unknown): void {
        if (req.state === 'settled')
            return;
        const slot = req.slot;
        const wasRunning = req.state === 'running';
        this.#finish(req, false, reason);
        if (wasRunning && slot !== null)
            this.#kill(slot);
        this.#pump();
    }

    #finish(req: PendingRequest, ok: boolean, value: unknown): void {
        if (req.state === 'settled')
            return;
        const wasQueued = req.state === 'queued';
        req.state = 'settled';

        if (req.timer !== null) {
            clearTimeout(req.timer);
            req.timer = null;
        }
        if (req.onAbort !== null) {
            req.signal?.removeEventListener('abort', req.onAbort);
            req.onAbort = null;
        }
        if (wasQueued) {
            const index = this.#queue.indexOf(req);
            if (index >= 0)
                this.#queue.splice(index, 1);
        }
        if (req.slot !== null && req.slot.current === req)
            req.slot.current = null;

        if (ok)
            req.resolve(value);
        else
            req.reject(value);
    }

    #kill(slot: WorkerSlot): void {
        if (slot.dead)
            return;
        slot.dead = true;
        this.#slots.delete(slot);
        slot.worker.terminate().catch(() => { });
    }

    // ------------------------------------------------------------------------------------------------
    // Public API
    // ------------------------------------------------------------------------------------------------

    public async exec(regex: RegExp, string: string, signal?: AbortSignal): Promise<RegExpExecArray | null> {
        assertRegExp(regex, 'RegExp.prototype.exec');
        const { result, lastIndex } = await this.#execute('exec', regex, string, {}, signal);
        syncLastIndex(regex, lastIndex);
        return restore(result, string);
    }
    public async test(regex: RegExp, string: string, signal?: AbortSignal): Promise<boolean> {
        assertRegExp(regex, 'RegExp.prototype.test');
        const { result, lastIndex } = await this.#execute('test', regex, string, {}, signal);
        syncLastIndex(regex, lastIndex);
        return result;
    }
    public async match(regex: RegExp, string: string, signal?: AbortSignal): Promise<RegExpMatchArray | null> {
        assertRegExp(regex, 'String.prototype.match');
        const { result, lastIndex } = await this.#execute('match', regex, string, {}, signal);
        syncLastIndex(regex, lastIndex);
        return restore(result, string);
    }
    public async search(regex: RegExp, string: string, signal?: AbortSignal): Promise<number> {
        assertRegExp(regex, 'String.prototype.search');
        const { result } = await this.#execute('search', regex, string, {}, signal);
        return result;
    }
    public async split(regex: RegExp, string: string, limit?: number, signal?: AbortSignal): Promise<string[]> {
        assertRegExp(regex, 'String.prototype.split');
        limit = limit === undefined ? undefined : limit >>> 0; // ToUint32, same as native
        const { result } = await this.#execute('split', regex, string, { limit }, signal);
        return result;
    }
    public matchAll(regex: RegExp, str: string, signal?: AbortSignal): AsyncIterableIterator<RegExpExecArray, undefined, undefined> {
        assertRegExp(regex, 'String.prototype.matchAll');
        if (!regex.flags.includes('g'))
            throw new TypeError('String.prototype.matchAll called with a non-global RegExp argument');
        signal?.throwIfAborted();
        const lastIndex = toLength(regex.lastIndex);
        return this.#matchAll(regex, str, lastIndex, signal);
    }
    async * #matchAll(regex: RegExp, input: string, startIndex: number, signal?: AbortSignal): AsyncGenerator<RegExpExecArray, undefined, undefined> {
        const unicode = regex.flags.includes('u') || regex.flags.includes('v');
        const payload = this.#share(regex, input); // built once, re-posted (O(1)) by every step
        let lastIndex = startIndex;
        try {
            for (; ;) {
                signal?.throwIfAborted();
                const response = await this.#request('exec', payload, lastIndex, {}, signal);
                if (response.result === null)
                    return undefined;
                // exec does not step over empty matches by itself
                lastIndex = response.result[0] === ''
                    ? advanceStringIndex(input, response.lastIndex, unicode)
                    : response.lastIndex;
                yield restore(response.result, input);
            }
        } finally {
            this.#release(payload);
        }
    }
    public async replace(regex: RegExp, string: string, replacer: string | ((match: RegExpExecArray) => string), signal?: AbortSignal): Promise<string> {
        assertRegExp(regex, 'String.prototype.replace');
        if (!regex.global)
            throw new TypeError('replaceAll must be called with a global RegExp');
        return await this.#replace('replaceAll', regex, string, replacer, signal);
    }
    public async replaceAll(regex: RegExp, string: string, replacer: string | ((match: RegExpExecArray) => string), signal?: AbortSignal): Promise<string> {
        assertRegExp(regex, 'String.prototype.replaceAll');
        return await this.#replace('replace', regex, string, replacer, signal);
    }

    async #replace(kind: 'replace' | 'replaceAll', regex: RegExp, input: string, replacer: string | ((match: RegExpExecArray) => string), signal: AbortSignal | undefined): Promise<string> {
        let matches: RegExpExecArray[];
        if (regex.global) {
            regex.lastIndex = 0; // native sets this first (and it is 0 again once the final exec fails)
            matches = [];
            for await (const match of this.#matchAll(regex, input, 0, signal))
                matches.push(match);
        } else {
            // Non-global: a single exec. Sticky regexes honour & update lastIndex, plain ones ignore it.
            const { result, lastIndex } = await this.#execute('exec', regex, input, {}, signal);
            syncLastIndex(regex, lastIndex);
            matches = result === null ? [] : [restore(result, input)];
        }

        if (typeof replacer === 'string') {
            const { result } = await this.#execute(kind, regex, input, { replacement: replacer }, signal);
            return result;
        }

        const parts: string[] = [];
        let nextPosition = 0;
        for (const match of matches) {
            const position = Math.max(Math.min(match.index, input.length), 0);
            if (position < nextPosition)
                continue;
            const replacement = replacer(match);
            parts.push(input.slice(nextPosition, position), replacement);
            nextPosition = position + match[0].length;
        }
        parts.push(input.slice(nextPosition));
        return parts.join('');
    }

    public [Symbol.dispose](): void {
        if (this.#disposed)
            return;
        this.#disposed = true;

        const error = new Error('PooledAsyncRegexRunner has been disposed');
        for (const req of [...this.#queue])
            this.#finish(req, false, error);
        for (const slot of [...this.#slots]) {
            const req = slot.current;
            this.#kill(slot);
            if (req !== null)
                this.#finish(req, false, error);
        }
    }
}

const workerEntry = `(${String(async () => {
    const { parentPort } = await import('node:worker_threads');
    if (parentPort === null)
        throw new Error('Regex worker must be run inside a worker thread');
    const port = parentPort;

    const maxCachedPayloads = 8;
    const cache = new Map<number, { readonly regex: RegExp; readonly input: string; }>();

    const strip = <T extends RegExpMatchArray | null>(match: T): T => {
        if (match === null)
            return match;
        match.input = '';
        return match;
    };

    // Decoder for the layout documented above PooledAsyncRegexRunner (must stay in sync with encodeRegexInput)
    const decode = (payload: SharedPayload): { readonly regex: RegExp; readonly input: string; } => {
        let entry = cache.get(payload.id);
        if (entry === undefined) {
            const bytes = Buffer.from(payload.buffer);
            let offset = 0;
            const sourceLength = bytes.readInt32LE(offset);
            offset += 4;
            const source = bytes.toString('utf16le', offset, offset + sourceLength);
            offset += sourceLength;
            const flagsLength = bytes.readInt8(offset);
            offset += 1;
            const flags = bytes.toString('latin1', offset, offset + flagsLength);
            offset += flagsLength;
            const inputLength = bytes.readInt32LE(offset);
            offset += 4;
            const input = bytes.toString('utf16le', offset, offset + inputLength);

            entry = { regex: new RegExp(source, flags), input };
            while (cache.size >= maxCachedPayloads) {
                const oldest = cache.keys().next();
                if (oldest.done === true)
                    break;
                cache.delete(oldest.value);
            }
        } else {
            cache.delete(payload.id); // re-inserted below to mark it as most recently used
        }
        cache.set(payload.id, entry);
        return entry;
    };

    const handlers = {
        exec: (regex, input) => strip(regex.exec(input)),
        match: (regex, input) => strip(input.match(regex)),
        search: (regex, input) => input.search(regex),
        split: (regex, input, { limit }) => input.split(regex, limit),
        test: (regex, input) => regex.test(input),
        replace: (regex, input, { replacement }) => input.replace(regex, replacement),
        replaceAll: (regex, input, { replacement }) => input.replaceAll(regex, replacement)
    } satisfies { [P in keyof WorkerContracts]: (regex: RegExp, input: string, msg: WorkerRequest<P>) => WorkerResponse<P>['result'] };
    function callHandler<T extends keyof WorkerContracts>(regex: RegExp, input: string, msg: WorkerRequest<T>): WorkerResponse<T>['result'] {
        const handler = handlers[msg.type];
        if (typeof handler !== 'function')
            throw new TypeError(`Unknown request type: ${(msg as { type: string; }).type}`);
        return handler(regex, input, msg as never);
    }

    function execute<T extends keyof WorkerContracts>(msg: WorkerRequest<T>): WorkerResponse<T> {
        const { regex, input } = decode(msg.payload);
        regex.lastIndex = msg.lastIndex;
        const result = callHandler(regex, input, msg);
        return {
            kind: 'result',
            id: msg.id,
            result,
            lastIndex: regex.lastIndex
        };
    }

    port.on('message', (msg: WorkerInbound) => {
        if (msg.type === 'release') {
            cache.delete(msg.payloadId);
            return;
        }

        try {
            port.postMessage(execute(msg));
        } catch (e: unknown) {
            const err = (typeof e === 'object' && e !== null ? e : {}) as { name?: unknown; message?: unknown; stack?: unknown; };
            const failure: { kind: 'error'; id: number; error: SerializedError; } = {
                kind: 'error',
                id: msg.id,
                error: {
                    name: typeof err.name === 'string' ? err.name : 'Error',
                    message: typeof err.message === 'string' ? err.message : String(e),
                    stack: typeof err.stack === 'string' ? err.stack : undefined
                }
            };
            port.postMessage(failure);
        }
    });

    const ready: WorkerOutbound = { kind: 'ready' };
    port.postMessage(ready);
})})()`;

function createWorker(memoryLimitMb?: number): Worker {
    return new Worker(workerEntry, {
        eval: true,
        execArgv: [],
        resourceLimits: memoryLimitMb === undefined ? undefined : { maxOldGenerationSizeMb: memoryLimitMb }
    });
}

interface SerializedError {
    readonly name: string;
    readonly message: string;
    readonly stack?: string | undefined;
}

interface SharedPayload {
    readonly id: number;
    readonly buffer: SharedArrayBuffer;
}

type WorkerContract<Type extends string, Result, Input = unknown> = {
    req: {
        readonly id: number;
        readonly type: Type;
        readonly payload: SharedPayload;
        readonly lastIndex: number;
    } & Input;
    res: {
        readonly kind: 'result';
        readonly id: number;
        readonly result: Result;
        readonly lastIndex: number;
    };
}
type WorkerContracts = {
    exec: WorkerContract<'exec', RegExpExecArray | null>;
    test: WorkerContract<'test', boolean>;
    match: WorkerContract<'match', RegExpMatchArray | null>;
    search: WorkerContract<'search', number>;
    split: WorkerContract<'split', string[], { readonly limit: number | undefined; }>;
    replace: WorkerContract<'replace', string, { readonly replacement: string; }>;
    replaceAll: WorkerContract<'replaceAll', string, { readonly replacement: string; }>;
}

interface WorkerControl {
    readonly type: 'release';
    readonly payloadId: number;
}
type WorkerRequest<T extends keyof WorkerContracts = keyof WorkerContracts> = WorkerContracts[T]['req'];
type WorkerResponse<T extends keyof WorkerContracts = keyof WorkerContracts> = WorkerContracts[T]['res'];
type WorkerInbound = WorkerRequest | WorkerControl;
type WorkerOutbound =
    | { readonly kind: 'ready'; }
    | WorkerResponse
    | { readonly kind: 'error'; readonly id: number; readonly error: SerializedError; };

interface WorkerSlot {
    readonly worker: Worker;
    current: PendingRequest | null;
    ready: boolean;
    dead: boolean;
    readonly payloads: Set<number>;
}

interface PendingRequest {
    readonly id: number;
    readonly message: WorkerRequest;
    readonly signal: AbortSignal | undefined;
    readonly resolve: (value: unknown) => void;
    readonly reject: (reason: unknown) => void;
    state: 'queued' | 'running' | 'settled';
    slot: WorkerSlot | null;
    timer: NodeJS.Timeout | null;
    onAbort: (() => void) | null;
}

function assertRegExp(value: unknown, method: string): asserts value is RegExp {
    if (!types.isRegExp(value))
        throw new TypeError(`${method} requires a RegExp`);
}

function encodeRegexInput(regex: RegExp, input: string): SharedArrayBuffer {
    const source = regex.source;
    const flags = regex.flags;
    const sourceBytes = source.length * 2; // UTF-16LE
    const inputBytes = input.length * 2;
    const buffer = new SharedArrayBuffer(4 + sourceBytes + 1 + flags.length + 4 + inputBytes);
    const bytes = Buffer.from(buffer);

    let offset = bytes.writeInt32LE(sourceBytes, 0);
    offset += bytes.write(source, offset, 'utf16le');
    offset = bytes.writeInt8(flags.length, offset);
    offset += bytes.write(flags, offset, 'latin1');
    offset = bytes.writeInt32LE(inputBytes, offset);
    bytes.write(input, offset, 'utf16le');
    return buffer;
}

function syncLastIndex(regex: RegExp, lastIndex: number): void {
    if (regex.global || regex.sticky)
        regex.lastIndex = lastIndex;
}

function advanceStringIndex(text: string, index: number, unicode: boolean): number {
    if (!unicode || index + 1 >= text.length)
        return index + 1;
    const codePoint = text.codePointAt(index);
    return index + (codePoint !== undefined && codePoint > 0xffff ? 2 : 1);
}

function toLength(value: unknown): number {
    const n = Math.trunc(Number(value));
    if (Number.isNaN(n) || n <= 0)
        return 0;
    return Math.min(n, Number.MAX_SAFE_INTEGER);
}

const errorConstructors = new Map<string, ErrorConstructor>([
    ['Error', Error],
    ['TypeError', TypeError],
    ['RangeError', RangeError],
    ['SyntaxError', SyntaxError],
    ['ReferenceError', ReferenceError],
    ['EvalError', EvalError],
    ['URIError', URIError]
]);

function reviveError(serialized: SerializedError): Error {
    const ctor = errorConstructors.get(serialized.name) ?? Error;
    const error = new ctor(serialized.message);
    if (ctor === Error && serialized.name !== 'Error')
        error.name = serialized.name;
    if (serialized.stack !== undefined)
        error.stack = serialized.stack;
    return error;
}

function restore<T extends RegExpMatchArray | null>(match: T, input: string): T {
    if (match === null)
        return match;
    match.input = input;
    if (match.groups !== undefined)
        Object.setPrototypeOf(match.groups, null);
    if (match.indices?.groups !== undefined)
        Object.setPrototypeOf(match.indices.groups, null);
    return match;
}
