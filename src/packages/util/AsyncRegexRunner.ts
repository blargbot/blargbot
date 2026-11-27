import { availableParallelism } from 'node:os';
import { types } from 'node:util';
import { Worker } from 'node:worker_threads';

import { whenAborted } from './whenAborted.js';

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

const defaultTimeout = Temporal.Duration.from({ seconds: 5 });

export class PooledAsyncRegexRunner implements AsyncRegexRunner, Disposable {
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

        this.#timeout = options.timeout ?? defaultTimeout;
        if (this.#timeout.sign <= 0)
            throw new RangeError('timeout must be a positive duration');

        const cap = options.workerMemoryCap;
        if (cap !== undefined) {
            if (!Number.isFinite(cap) || cap <= 0)
                throw new RangeError('workerMemoryCap must be a positive number of bytes');
            this.#memoryLimitMb = Math.max(16, Math.ceil(cap / (1024 * 1024)));
        }
    }

    #defaultSignal(): AbortSignal {
        return AbortSignal.timeout(this.#timeout.total({
            unit: 'milliseconds',
            relativeTo: Temporal.Now.zonedDateTimeISO()
        }));
    }

    #serialize(regex: RegExp, input: string): SharedPayload {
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
        signal: AbortSignal,
        limit?: number
    ): Promise<WorkerContracts[Kind]['res']> {
        const payload = this.#serialize(regex, input);
        try {
            return await this.#request(kind, payload, regex.lastIndex, signal, limit);
        } finally {
            this.#release(payload);
        }
    }

    async #request<Kind extends keyof WorkerContracts>(
        kind: Kind,
        payload: SharedPayload,
        lastIndex: number,
        signal: AbortSignal,
        limit?: number
    ): Promise<WorkerContracts[Kind]['res']> {
        const { resolve, reject, promise } = Promise.withResolvers();
        if (this.#disposed)
            throw new Error('PooledAsyncRegexRunner has been disposed');
        signal.throwIfAborted();

        const id = ++this.#nextId;
        const req: PendingRequest = {
            id,
            message: { id, type: kind, payload, lastIndex, limit },
            resolve,
            reject,
            state: 'queued',
            slot: null,
            onAbort: whenAborted(signal, () => this.#cancel(req, signal.reason))
        };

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
        return this.#slots.values().find(v => !v.dead && v.current === null);
    }

    #spawn(): WorkerSlot {
        const worker = createWorker(this.#memoryLimitMb);
        const slot: WorkerSlot = { worker, current: null, dead: false, payloads: new Set() };
        worker.on('message', (message: WorkerMessage) => this.#onMessage(slot, message));
        worker.on('error', (error: unknown) => this.#onWorkerFailure(slot, error));
        worker.on('exit', (code: number) => this.#onWorkerFailure(slot, new Error(`Regex worker exited unexpectedly (code ${code})`)));
        worker.on('exit', () => this.#slots.delete(slot));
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
    }

    #onMessage(slot: WorkerSlot, message: WorkerMessage): void {
        if (slot.dead)
            return;

        const req = slot.current;
        if (req?.id !== message.id)
            return;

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
        this.#pump();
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

        req.onAbort[Symbol.dispose]();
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
        slot.worker.terminate().catch(() => { });
    }

    public async exec(regex: RegExp, string: string, signal?: AbortSignal): Promise<RegExpExecArray | null> {
        assertRegExp(regex, 'RegExp.prototype.exec');
        const { result, lastIndex } = await this.#execute('exec', regex, string, signal ?? this.#defaultSignal());
        syncLastIndex(regex, lastIndex);
        return restore(result, string);
    }

    public async test(regex: RegExp, string: string, signal?: AbortSignal): Promise<boolean> {
        assertRegExp(regex, 'RegExp.prototype.test');
        const { result, lastIndex } = await this.#execute('test', regex, string, signal ?? this.#defaultSignal());
        syncLastIndex(regex, lastIndex);
        return result;
    }

    public async match(regex: RegExp, string: string, signal?: AbortSignal): Promise<RegExpMatchArray | null> {
        assertRegExp(regex, 'String.prototype.match');
        const { result, lastIndex } = await this.#execute('match', regex, string, signal ?? this.#defaultSignal());
        syncLastIndex(regex, lastIndex);
        return restore(result, string);
    }

    public async search(regex: RegExp, string: string, signal?: AbortSignal): Promise<number> {
        assertRegExp(regex, 'String.prototype.search');
        const { result } = await this.#execute('search', regex, string, signal ?? this.#defaultSignal());
        return result;
    }

    public async split(regex: RegExp, string: string, limit?: number, signal?: AbortSignal): Promise<string[]> {
        assertRegExp(regex, 'String.prototype.split');
        const uint32Limit = limit === undefined ? undefined : limit >>> 0;
        const { result } = await this.#execute('split', regex, string, signal ?? this.#defaultSignal(), uint32Limit);
        return result;
    }

    public matchAll(regex: RegExp, str: string, signal?: AbortSignal): AsyncIterableIterator<RegExpExecArray, undefined, undefined> {
        assertRegExp(regex, 'String.prototype.matchAll');
        if (!regex.flags.includes('g'))
            throw new TypeError('String.prototype.matchAll called with a non-global RegExp argument');
        return this.#matchAll(regex, str, signal ?? this.#defaultSignal());
    }

    public async replace(regex: RegExp, string: string, replacer: string | ((match: RegExpExecArray) => string), signal?: AbortSignal): Promise<string> {
        assertRegExp(regex, 'String.prototype.replace');
        if (!regex.global)
            throw new TypeError('replaceAll must be called with a global RegExp');
        return await this.#replace(regex, string, replacer, signal ?? this.#defaultSignal());
    }

    public async replaceAll(regex: RegExp, string: string, replacer: string | ((match: RegExpExecArray) => string), signal?: AbortSignal): Promise<string> {
        assertRegExp(regex, 'String.prototype.replaceAll');
        return await this.#replace(regex, string, replacer, signal ?? this.#defaultSignal());
    }

    async * #matchAll(regex: RegExp, input: string, signal: AbortSignal): AsyncGenerator<RegExpExecArray, undefined, undefined> {
        const unicode = regex.flags.includes('u') || regex.flags.includes('v');
        const payload = this.#serialize(regex, input);
        let { lastIndex } = regex;
        try {
            for (; ;) {
                signal.throwIfAborted();
                const response = await this.#request('exec', payload, lastIndex, signal);
                if (response.result === null)
                    return undefined;
                lastIndex = response.result[0] === ''
                    ? advanceStringIndex(input, response.lastIndex, unicode)
                    : response.lastIndex;
                yield restore(response.result, input);
            }
        } finally {
            this.#release(payload);
        }
    }

    async #replace(regex: RegExp, string: string, replacer: string | ((match: RegExpExecArray) => string), signal: AbortSignal): Promise<string> {
        if (typeof replacer === 'string')
            replacer = toReplacer(replacer);

        let matches: RegExpExecArray[];
        if (regex.global) {
            regex.lastIndex = 0;
            matches = [];
            for await (const match of this.#matchAll(regex, string, signal))
                matches.push(match);
        } else {
            const { result, lastIndex } = await this.#execute('exec', regex, string, signal);
            syncLastIndex(regex, lastIndex);
            matches = [restore(result, string)].filter(v => v !== null);
        }

        const parts: string[] = [];
        let nextPosition = 0;
        for (const match of matches) {
            const position = Math.max(Math.min(match.index, string.length), 0);
            if (position < nextPosition)
                continue;
            parts.push(string.slice(nextPosition, position), replacer(match));
            nextPosition = position + match[0].length;
        }
        parts.push(string.slice(nextPosition));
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

    const cache = new Map<number, { readonly regex: RegExp; readonly input: string; }>();

    const strip = (match: RegExpExecArray): RegExpExecArray => {
        match.input = '';
        return match;
    };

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
            while (cache.size >= 8) {
                const oldest = cache.keys().next();
                if (oldest.done === true)
                    break;
                cache.delete(oldest.value);
            }
        } else {
            cache.delete(payload.id);
        }
        cache.set(payload.id, entry);
        return entry;
    };

    port.on('message', (msg: WorkerInbound) => {
        if (msg.type === 'release') {
            cache.delete(msg.payloadId);
            return;
        }

        try {
            const { regex, input } = decode(msg.payload);
            regex.lastIndex = msg.lastIndex;

            let result: unknown;
            switch (msg.type) {
                case 'exec': {
                    const match = regex.exec(input);
                    result = match === null ? null : strip(match);
                    break;
                }
                case 'test':
                    result = regex.test(input);
                    break;
                case 'match': {
                    const match = input.match(regex);
                    result = match === null ? null : regex.global ? match : strip(match as RegExpExecArray);
                    break;
                }
                case 'search':
                    result = input.search(regex);
                    break;
                case 'split':
                    result = input.split(regex, msg.limit);
                    break;
                default:
                    throw new TypeError(`Unknown request type: ${(msg as { type: string; }).type}`);
            }

            const response: { kind: 'result'; id: number; result: unknown; lastIndex: number; } = {
                kind: 'result',
                id: msg.id,
                result,
                lastIndex: regex.lastIndex
            };
            port.postMessage(response);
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

type WorkerContract<Type extends string, Result> = {
    req: {
        readonly id: number;
        readonly type: Type;
        readonly payload: SharedPayload;
        readonly lastIndex: number;
        readonly limit: number | undefined;
    };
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
    split: WorkerContract<'split', string[]>;
}

interface WorkerControl {
    readonly type: 'release';
    readonly payloadId: number;
}
type WorkerRequest = WorkerContracts[keyof WorkerContracts]['req'];
type WorkerInbound = WorkerRequest | WorkerControl;
type WorkerMessage =
    | WorkerContracts[keyof WorkerContracts]['res']
    | { readonly kind: 'error'; readonly id: number; readonly error: SerializedError; };

interface WorkerSlot {
    readonly worker: Worker;
    current: PendingRequest | null;
    dead: boolean;
    readonly payloads: Set<number>;
}

interface PendingRequest {
    readonly id: number;
    readonly message: WorkerRequest;
    readonly onAbort: Disposable;
    readonly resolve: (value: unknown) => void;
    readonly reject: (reason: unknown) => void;
    state: 'queued' | 'running' | 'settled';
    slot: WorkerSlot | null;
}

function assertRegExp(value: unknown, method: string): asserts value is RegExp {
    if (!types.isRegExp(value))
        throw new TypeError(`${method} requires a RegExp`);
}

function encodeRegexInput(regex: RegExp, input: string): SharedArrayBuffer {
    const source = regex.source;
    const flags = regex.flags;
    const sourceBytes = source.length * 2;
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

// eslint-disable-next-line @typescript-eslint/naming-convention
const ReplacerTokenType = {
    Literal: 0,
    Match: 1,
    Prefix: 2,
    Suffix: 3,
    Indexed: 4,
    Named: 5
} as const;
const nextCharToken = {
    '&': { type: ReplacerTokenType.Match },
    '`': { type: ReplacerTokenType.Prefix },
    '\'': { type: ReplacerTokenType.Suffix }
} as const;
function toReplacer(template: string): (match: RegExpExecArray) => string {
    type Token =
        | { type: typeof ReplacerTokenType.Literal; value: string; }
        | { type: typeof ReplacerTokenType.Match; }
        | { type: typeof ReplacerTokenType.Prefix; }
        | { type: typeof ReplacerTokenType.Suffix; }
        | { type: typeof ReplacerTokenType.Indexed; index: number; }
        | { type: typeof ReplacerTokenType.Named; name: string; };

    const tokens: Token[] = [];
    const captureCount = 99; // Actual availability is checked at execution time.
    let start = 0;

    function push(index: number, token: Token): void {
        flush(index);
        tokens.push(token);
    }
    function flush(end: number): void {
        if (start < end) {
            tokens.push({ type: ReplacerTokenType.Literal, value: template.slice(start, end) });
            start = end;
        }
    };

    for (let i = 0; i < template.length; i++) {
        if (template[i] !== '$' || i + 1 >= template.length)
            continue;

        const next = template[i + 1];
        if (next === '$') {
            i++;
        } else if (Object.hasOwn(nextCharToken, next)) {
            push(i++, nextCharToken[next]);
        } else if (next >= '0' && next <= '9') {
            const two = template.slice(i + 1, i + 3);
            const twoDigits = /^[0-9]{2}$/.test(two) ? Number(two) : -1;

            if (twoDigits >= 1 && twoDigits <= captureCount) {
                push(i, { type: ReplacerTokenType.Indexed, index: twoDigits });
                i += 2;
            } else {
                const oneDigit = Number(next);
                if (oneDigit >= 1 && oneDigit <= captureCount) {
                    push(i++, { type: ReplacerTokenType.Indexed, index: oneDigit });
                }
            }
        } else if (next === '<') {
            const end = template.indexOf('>', i + 2);

            if (end !== -1) {
                push(i, {
                    type: ReplacerTokenType.Named,
                    name: template.slice(i + 2, end)
                });
                i = end;
            }
        }
    }

    flush(template.length);

    return (match: RegExpExecArray): string => {
        const { input, index: position } = match;
        const matched = match[0];
        const groups = match.groups;
        const actualCaptureCount = match.length - 1;

        const out = [];
        for (const token of tokens) {
            switch (token.type) {
                case ReplacerTokenType.Literal:
                    out.push(token.value);
                    break;
                case ReplacerTokenType.Match:
                    out.push(matched);
                    break;
                case ReplacerTokenType.Prefix:
                    out.push(input.slice(0, position));
                    break;
                case ReplacerTokenType.Suffix:
                    out.push(input.slice(Math.min(position + matched.length, input.length)));
                    break;
                case ReplacerTokenType.Indexed:
                    if (token.index <= actualCaptureCount) {
                        out.push(match[token.index] ?? '');
                    } else {
                        out.push(`$${token.index}`);
                    }
                    break;
                case ReplacerTokenType.Named:
                    if (groups !== undefined && token.name in groups) {
                        out.push(groups[token.name]);
                    } else {
                        out.push(`$<${token.name}>`);
                    }
                    break;
            }
        }

        return out.join('');
    };
}
