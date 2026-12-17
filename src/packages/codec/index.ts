type AnyCodec = Codec<unknown>;
type AnyCodecEncoder = CodecEncoder<unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObjectCodec = ObjectCodec<any>
type ObjectCodecProperty = {
    readonly key: string | symbol;
    readonly encoder: AnyCodecEncoder;
    readonly optional: boolean;
}

export interface CodecEncoder<T> {
    test(this: void, value: unknown, context: CodecContext): boolean;
    measure(this: void, value: T, context: CodecContext): number;
    read(this: void, buffer: ByteCursor, context: CodecContext): T;
    write(this: void, value: T, buffer: ByteCursor, context: CodecContext): void;
}

export interface TransformCodecOptions<From, To> {
    test(this: void, value: unknown, ctx: CodecContext): boolean;
    encode(this: void, value: From, ctx: CodecContext): To;
    decode(this: void, value: To): From;
}

export interface RecursiveCodecOptions<T extends object> {
    test(this: void, value: object, ctx: CodecContext): boolean;
    measure(this: void, value: T, ctx: CodecContext): number;
    create(this: void, buffer: ByteCursor, ctx: CodecContext): T;
    populate(this: void, value: T, buffer: ByteCursor, ctx: CodecContext): void;
    write(this: void, value: T, buffer: ByteCursor, ctx: CodecContext): void;
}

export interface CollectionCodecOptions<T extends object, E> {
    getElements(this: void, collection: T): Iterable<E>;
    testCollection(this: void, collection: object, ctx: CodecContext): boolean;
    testElement(this: void, element: unknown, ctx: CodecContext, index: number): boolean;
    measure(this: void, element: E, ctx: CodecContext, index: number): number;
    count: ((this: void, collection: T) => number) | number;
    create(this: void): T;
    populate(this: void, collection: T, buffer: ByteCursor, ctx: CodecContext, index: number): void;
    write(this: void, element: E, buffer: ByteCursor, ctx: CodecContext, index: number): void;
}

export type ClassCodecData = string | number | bigint | boolean | null | undefined | { [key: string]: ClassCodecData; } | ClassCodecData[];

const omitted = Symbol();
// eslint-disable-next-line @typescript-eslint/naming-convention
const ExactMap = makeExactMap();
type ExactMap<K, V> = InstanceType<typeof ExactMap<K, V>>;
// eslint-disable-next-line @typescript-eslint/no-namespace
export declare namespace Codec {
    type Infer<T extends AnyCodec> = CodecType<T>
}
export class Codec<T> {
    static readonly #valueLiteralCache = new ExactMap<unknown, AnyCodec>();
    static readonly #literalValue = new WeakMap<object, unknown>();
    static readonly #optionalBrand = new WeakMap<object, true>();
    static readonly #objectLiteralCache = new WeakMap<object, AnyCodec>();
    static readonly #objectConfig = new WeakMap<object, { readonly strict: boolean; readonly properties: readonly ObjectCodecProperty[]; }>();
    static readonly #unionEncoders = new WeakMap<object, readonly AnyCodecEncoder[]>();

    public readonly encoder: CodecEncoder<T>;

    public constructor(encoder: CodecEncoder<T>) {
        this.encoder = Object.freeze(encoder);
    }

    public decode(buffer: ArrayBufferView): T {
        const source = new ByteCursor(buffer);
        const result = this.encoder.read(source, new CodecContext());
        if (source.remain !== 0)
            throw new Error('Buffer was not exhausted when reading. Excess data indicates an encode/decode bug.');
        return result;
    }

    public encode(value: T): Uint8Array {
        const context = new CodecContext();
        if (!this.encoder.test(value, context))
            throw new Error('Value does not match this codec.');
        const result = new Uint8Array(this.encoder.measure(value, context));
        const source = new ByteCursor(result);
        this.encoder.write(value, source, context);
        return result;
    }

    public static lazy<T>(this: void, getter: () => Codec<T>): Codec<T> {
        let encoder: CodecEncoder<T> | undefined;
        const getEncoder = (): CodecEncoder<T> => encoder ??= getter().encoder;
        return new Codec({
            test: (v, ctx) => getEncoder().test(v, ctx),
            measure: (v, ctx) => getEncoder().measure(v, ctx),
            read: (b, ctx) => getEncoder().read(b, ctx),
            write: (v, b, ctx) => getEncoder().write(v, b, ctx)
        });
    }

    public static instanceOf<T extends object, Data extends ClassCodecData>(
        cls: abstract new (...args: never) => T,
        deconstruct: (value: T) => Data,
        reconstruct: (input: NoInfer<Data>) => T,
        codec?: Codec<Data>
    ): Codec<T> {
        const encode = (v: T): Data => structuredClone(deconstruct(v));
        const inner = codec?.encoder ?? Codec.#classCodecData.encoder;
        return new Codec<T>({
            test: v => v instanceof cls,
            measure: (v, ctx) => {
                const data = ctx.memoize(v, encode);
                return inner.measure(data, ctx);
            },
            read: (b, ctx) => {
                const result = inner.read(b, ctx);
                return reconstruct(result as Data);
            },
            write: (v, b, ctx) => {
                const data = ctx.memoize(v, encode);
                inner.write(data, b, ctx);
            }
        });
    }

    public static stringify<T extends { toString(): string; }>(this: void, type: new (value: string) => T): Codec<T>
    public static stringify<T extends { toString(): string; }>(this: void, type: abstract new (...args: never) => T, revive: (value: string) => T): Codec<T>
    public static stringify<T extends { toString(): string; }>(this: void, ...args:
        | [type: new (value: string) => T]
        | [type: abstract new (...args: never) => T, revive: (value: string) => T]
    ): Codec<T> {
        const [type, revive] = args.length === 1
            ? [args[0], (v: string) => new args[0](v)]
            : args;

        return Codec.instanceOf(type, v => v.toString(), revive, Codec.string);
    }

    public static transform<T, C>(this: void, codec: Codec<C>, options: TransformCodecOptions<T, C>): Codec<T> {
        const encoder = codec.encoder;
        const { test, decode } = options;
        // used as a cache key, needs to be a unique instance per codec
        const encode = options.encode.bind(undefined);
        return new Codec({
            test: (v, ctx) => test(v, ctx) && encoder.test(ctx.memoize(v as T, encode), ctx),
            measure: (v, ctx) => encoder.measure(ctx.memoize(v, encode), ctx),
            read: (b, ctx) => decode(encoder.read(b, ctx)),
            write: (v, b, ctx) => encoder.write(ctx.memoize(v, encode), b, ctx)
        });
    }

    public transform<R>(options: TransformCodecOptions<R, T>): Codec<R> {
        return Codec.transform(this, options);
    }

    /**
     * Creates a codec for values that may (indirectly) contain themselves, or which may be referenced from several places.
     *
     * The first time a given object is seen by this codec it is written in full. Any later occurrence is written as a reference
     * to the first one, so shared references round trip as shared references and cycles are broken rather than recursing forever.
     * Each recursive codec tracks its own values, so a reference only ever refers to a value that the same codec wrote.
     *
     * When reading, the value is made by `create` and registered _before_ `populate` is called, so that anything inside of it
     * can refer back to it. `create` should do as little as possible (e.g. make an empty container) and `populate` should fill it.
     * References that cannot be resolved yet (the value is still being created, or is an intermediate that a transform will replace)
     * are rejected with an error.
     */
    public static recursive<T extends object>(this: void, options: RecursiveCodecOptions<T>): Codec<T> {
        // used as cache keys, needs to be unique per codec
        const createSeenSet = (): Set<object> => new Set();
        const createMeasureMap = (): Map<object, number> => new Map();
        const createWriteMap = (): Map<object, number> => new Map();
        const createSlots = (): RecursionSlot[] => [];
        const { create, measure, populate, test, write } = options;
        return new Codec({
            test: (value, ctx) => {
                switch (typeof value) {
                    case 'object':
                    case 'function': {
                        if (value === null)
                            return false;
                        const seen = ctx.memoize(undefined, createSeenSet);
                        // Already being tested, or already passed, so assume it passes rather than recursing forever.
                        if (seen.has(value))
                            return true;
                        seen.add(value);
                        if (test(value, ctx))
                            return true;
                        // A failed attempt must not make a later attempt (e.g. another union member) pass unchecked.
                        seen.delete(value);
                        return false;
                    }
                    default:
                        return false;
                }
            },
            measure: (value, ctx) => {
                const indexes = ctx.memoize(undefined, createMeasureMap);
                const index = indexes.get(value);
                if (index !== undefined)
                    return Codec.#size.measure(index + 1, ctx);
                indexes.set(value, indexes.size);
                return Codec.#size.measure(0, ctx) + measure(value, ctx);
            },
            read: (buffer, ctx) => {
                const slots = ctx.memoize(undefined, createSlots);
                const header = Codec.#size.read(buffer, ctx);
                if (header > 0) {
                    const slot = slots[header - 1] as RecursionSlot | undefined;
                    if (slot === undefined)
                        throw new Error(`Unknown backref index: ${header - 1}.`);
                    if (slot.value === undefined)
                        throw new Error('Recursive data structure cannot refer to itself in its own constructor.');
                    return slot.value as T;
                }

                // The index is allocated before creating anything so that it matches the order used when writing.
                const slot: RecursionSlot = { value: undefined };
                slots.push(slot);
                const value = create(buffer, ctx);
                slot.value = value;
                populate(value, buffer, ctx);
                return value;
            },
            write: (value, buffer, ctx) => {
                const indexes = ctx.memoize(undefined, createWriteMap);
                const index = indexes.get(value);
                if (index !== undefined) {
                    Codec.#size.write(index + 1, buffer, ctx);
                    return;
                }
                indexes.set(value, indexes.size);
                Codec.#size.write(0, buffer, ctx);
                write(value, buffer, ctx);
            }
        });
    }

    public static readonly never = new Codec<never>({
        test: () => false,
        measure: () => { throw new Error('Codec.never cannot measure anything'); },
        read: () => { throw new Error('Codec.never cannot read anything'); },
        write: () => { throw new Error('Codec.never cannot write anything'); }
    });
    public static readonly undefined = Codec.literal(undefined, { cache: true });
    public static readonly void = new Codec({
        test: () => true,
        measure: () => 0,
        read: () => { },
        write: () => { }
    });
    public static readonly null = Codec.literal(null, { cache: true });
    public static readonly true = Codec.literal(true, { cache: true });
    public static readonly false = Codec.literal(false, { cache: true });
    public static readonly json = new Codec<unknown>({
        test: (v, ctx) => {
            try {
                const json = ctx.memoize(v, jsonStringify);
                return typeof json === 'string';
            } catch {
                return false;
            }
        },
        measure: (v, ctx) => {
            const json = ctx.memoize(v, jsonStringify);
            return Codec.#string.measure(json, ctx);
        },
        read: (b, ctx) => {
            const json = Codec.#string.read(b, ctx);
            return JSON.parse(json);
        },
        write: (v, b, ctx) => {
            const json = ctx.memoize(v, jsonStringify);
            Codec.#string.write(json, b, ctx);
        }
    });
    public static readonly boolean = new Codec<boolean>({
        test: v => typeof v === 'boolean',
        measure: () => 1,
        read: b => b.takeByte() > 0,
        write: (v, b) => b.pushByte(v ? 1 : 0)
    });
    public static readonly int8 = Codec.#fixedIntCodec(1, true);
    public static readonly uint8 = Codec.#fixedIntCodec(1, false);
    public static readonly int16 = Codec.#fixedIntCodec(2, true);
    public static readonly uint16 = Codec.#fixedIntCodec(2, false);
    public static readonly int32 = Codec.#fixedIntCodec(4, true);
    public static readonly uint32 = Codec.#fixedIntCodec(4, false);
    public static readonly int64 = Codec.#fixedBigIntCodec(8, true);
    public static readonly uint64 = Codec.#fixedBigIntCodec(8, false);
    public static readonly float16 = Codec.#fixedFloatCodec(2);
    public static readonly float32 = Codec.#fixedFloatCodec(4);
    public static readonly float64 = Codec.#fixedFloatCodec(8);
    public static readonly number = Codec.float64;
    public static readonly bigint = new Codec<bigint>({
        test: v => typeof v === 'bigint',
        measure(v, ctx) {
            if (v === 0n)
                return Codec.#size.measure(0, ctx);
            const bytes = bigUtil.byteCount(v);
            const signTag = v < 0n ? 1 : 0;
            return Codec.#size.measure((bytes << 1) + signTag, ctx) + bytes;
        },
        read: (b, ctx) => {
            const header = Codec.#size.read(b, ctx);
            const bytes = header >> 1;
            if (bytes === 0)
                return 0n;
            const sign = (header & 1) === 1 ? -1n : 1n;
            const span = b.takeView(bytes);
            let result = 0n;
            let offset = bytes;
            let shift = 0n;
            if ((offset & 1) !== 0) {
                result += BigInt(span.getUint8(offset -= 1));
                shift += 8n;
            }
            if ((offset & 2) !== 0) {
                result += BigInt(span.getUint16(offset -= 2)) << shift;
                shift += 16n;
            }
            if ((offset & 4) !== 0) {
                result += BigInt(span.getUint32(offset -= 4)) << shift;
                shift += 32n;
            }
            while (offset > 0) {
                result += span.getBigUint64(offset -= 8) << shift;
                shift += 64n;
            }
            return result * sign;
        },
        write(v, b, ctx) {
            if (v === 0n) {
                Codec.#size.write(0, b, ctx);
                return;
            }
            const bytes = bigUtil.byteCount(v);
            const signTag = v < 0n ? 1 : 0;
            Codec.#size.write((bytes << 1) + signTag, b, ctx);
            v = bigUtil.abs(v);
            const span = b.takeView(bytes);
            let offset = bytes;
            if ((offset & 1) !== 0) {
                span.setUint8(offset -= 1, Number(v & 0xFFn));
                v >>= 8n;
            }
            if ((offset & 2) !== 0) {
                span.setUint16(offset -= 2, Number(v & 0xFFFFn));
                v >>= 16n;
            }
            if ((offset & 4) !== 0) {
                span.setUint32(offset -= 4, Number(v & 0xFFFF_FFFFn));
                v >>= 32n;
            }
            while (offset > 0) {
                span.setBigUint64(offset -= 8, v);
                v >>= 64n;
            }
        }
    });

    public static readonly string = new Codec<string>({
        test: v => typeof v === 'string',
        measure: (v, ctx) => {
            const bytes = Buffer.byteLength(v);
            return Codec.#size.measure(bytes, ctx) + bytes;
        },
        read: (b, ctx) => {
            const bytes = Codec.#size.read(b, ctx);
            return utf8Decoder.decode(b.takeRaw(bytes));
        },
        write: (v, b, ctx) => {
            const bytes = Buffer.byteLength(v);
            Codec.#size.write(bytes, b, ctx);
            utf8Encoder.encodeInto(v, b.takeRaw(bytes));
        }
    });
    static readonly #string = Codec.string.encoder;

    public static readonly url = new Codec<URL>({
        test: v => v instanceof URL,
        measure: (v, ctx) => Codec.#string.measure(v.toString(), ctx),
        read: (b, ctx) => new URL(Codec.#string.read(b, ctx)),
        write: (v, b, ctx) => Codec.#string.write(v.toString(), b, ctx)
    });

    static #wellKnownNames(this: void): ReadonlyMap<symbol, string> {
        const names = new Map<symbol, string>();
        for (const key of Reflect.ownKeys(Symbol)) {
            // eslint-disable-next-line @typescript-eslint/unbound-method
            const s = Symbol[key as keyof typeof Symbol];
            if (typeof key === 'string' && typeof s === 'symbol')
                names.set(s, key);
        }
        return names;
    }

    static #wellKnownByName(this: void, name: string): symbol | undefined {
        // eslint-disable-next-line @typescript-eslint/unbound-method
        const s: unknown = Object.hasOwn(Symbol, name) ? Symbol[name] : undefined;
        return typeof s === 'symbol' ? s : undefined;
    }

    public static readonly knownSymbol: Codec<symbol> = Codec.union([
        Codec.string.transform<symbol>({
            test: v => typeof v === 'symbol' && Symbol.keyFor(v) !== undefined,
            encode: v => Symbol.keyFor(v)!,
            decode: v => Symbol.for(v)
        }),
        Codec.string.transform<symbol>({
            test: (v, ctx) => typeof v === 'symbol' && ctx.memoize(undefined, Codec.#wellKnownNames).has(v),
            encode: (v, ctx) => ctx.memoize(undefined, Codec.#wellKnownNames).get(v)!,
            decode: v => {
                const symbol = Codec.#wellKnownByName(v);
                if (symbol === undefined)
                    throw new Error(`Unknown well known symbol: ${v}.`);
                return symbol;
            }
        })
    ]);

    public static refine<T, R extends T>(this: void, codec: Codec<T>, filter: (value: T) => value is R): Codec<R>;
    public static refine<T>(this: void, codec: Codec<T>, filter: (value: T) => boolean): Codec<T>;
    public static refine<T>(this: void, codec: Codec<T>, filter: (value: T) => boolean): Codec<T> {
        const test = codec.encoder.test;
        return new Codec({
            ...codec.encoder,
            test: (v, ctx) => test(v, ctx) && filter(v as T)
        });
    }

    public refine<R extends T>(filter: (value: T) => value is R): Codec<R>
    public refine(filter: (value: T) => boolean): Codec<T>
    public refine(filter: (value: T) => boolean): Codec<T> {
        return Codec.refine(this, filter);
    }

    public static readonly size = new Codec<number>({
        test: v => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 2 ** 61,
        measure: v => {
            const [high, low] = splitInt64(v);
            const bitLength = high > 0
                ? 64 - Math.clz32(high)
                : 32 - Math.clz32(low);

            return 1 + Math.ceil(Math.max(0, bitLength - 5) / 8);
        },
        read: (b) => {
            const first = b.takeByte();
            const extra = first >>> 5;
            let result = first & ~0 >>> 27;
            if (extra === 0)
                return result;

            const span = b.takeView(extra);
            let offset = extra;
            let scale = 1 << 5;
            if ((extra & 1) !== 0) {
                result += span.getUint8(offset -= 1) * scale;
                scale *= 1 << 8;
            }
            if ((extra & 2) !== 0) {
                result += span.getUint16(offset -= 2) * scale;
                scale *= 1 << 16;
            }
            if ((extra & 4) !== 0) {
                result += span.getUint32(offset - 4) * scale;
            }
            return result;
        },
        write: (v, b, ctx) => {
            const size = Codec.#size.measure(v, ctx);
            const extra = size - 1;
            const span = b.takeView(size);
            span.setUint8(0, extra << 5 | v % (1 << 5));

            let rest = Math.floor(v / (1 << 5));
            let offset = size;
            if ((extra & 1) !== 0) {
                span.setUint8(offset -= 1, rest);
                rest = Math.floor(rest / (1 << 8));
            }
            if ((extra & 2) !== 0) {
                span.setUint16(offset -= 2, rest);
                rest = Math.floor(rest / (1 << 16));
            }
            if ((extra & 4) !== 0) {
                span.setUint32(offset - 4, rest);
            }
        }
    });
    static readonly #size = Codec.size.encoder;

    public static readonly bytes = new Codec<Uint8Array>({
        test: v => v instanceof Uint8Array,
        measure: (v, ctx) => Codec.#size.measure(v.length, ctx) + v.length,
        read: (b, ctx) => {
            const byteCount = Codec.#size.read(b, ctx);
            return b.takeRaw(byteCount).slice();
        },
        write: (v, b, ctx) => {
            Codec.#size.write(v.length, b, ctx);
            b.takeRaw(v.length).set(v);
        }
    });

    public static readonly bytesView = new Codec<Uint8Array>({
        test: v => v instanceof Uint8Array,
        measure: (v, ctx) => Codec.#size.measure(v.length, ctx) + v.length,
        read: (b, ctx) => {
            const byteCount = Codec.#size.read(b, ctx);
            return b.takeRaw(byteCount);
        },
        write: (v, b, ctx) => {
            Codec.#size.write(v.length, b, ctx);
            b.takeRaw(v.length).set(v);
        }
    });

    public static readonly buffer = new Codec<ArrayBufferView>({
        test: v => ArrayBuffer.isView(v),
        measure: (v, ctx) => Codec.#size.measure(v.byteLength, ctx) + v.byteLength,
        read: (b, ctx) => {
            const byteCount = Codec.#size.read(b, ctx);
            return b.takeRaw(byteCount).slice();
        },
        write: (v, b, ctx) => {
            Codec.#size.write(v.byteLength, b, ctx);
            b.takeRaw(v.byteLength).set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
        }
    });

    public static readonly bufferView = new Codec<ArrayBufferView>({
        test: v => ArrayBuffer.isView(v),
        measure: (v, ctx) => Codec.#size.measure(v.byteLength, ctx) + v.byteLength,
        read: (b, ctx) => {
            const byteCount = Codec.#size.read(b, ctx);
            return b.takeRaw(byteCount);
        },
        write: (v, b, ctx) => {
            Codec.#size.write(v.byteLength, b, ctx);
            b.takeRaw(v.byteLength).set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
        }
    });

    public static readonly date = Codec.string.transform<Date>({
        test: v => v instanceof Date && !Number.isNaN(v.getTime()),
        encode: v => v.toISOString(),
        decode: v => new Date(v)
    });

    public static readonly temporal = {
        instant: Codec.instanceOf(Temporal.Instant, v => v.epochNanoseconds, v => Temporal.Instant.fromEpochNanoseconds(v), Codec.bigint),
        zonedDateTime: Codec.stringify(Temporal.ZonedDateTime, v => Temporal.ZonedDateTime.from(v)),
        plainDateTime: Codec.stringify(Temporal.PlainDateTime, v => Temporal.PlainDateTime.from(v)),
        plainDate: Codec.stringify(Temporal.PlainDate, v => Temporal.PlainDate.from(v)),
        plainTime: Codec.stringify(Temporal.PlainTime, v => Temporal.PlainTime.from(v)),
        plainYearMonth: Codec.stringify(Temporal.PlainYearMonth, v => Temporal.PlainYearMonth.from(v)),
        plainMonthDay: Codec.stringify(Temporal.PlainMonthDay, v => Temporal.PlainMonthDay.from(v)),
        duration: Codec.stringify(Temporal.Duration, v => Temporal.Duration.from(v))
    };

    public static literal<const T>(this: void, value: T, options?: { cache?: boolean; }): Codec<T>
    public static literal(this: void, value: unknown, options?: { cache?: boolean; }): Codec<unknown> {
        const doCache = options?.cache;
        switch (typeof value) {
            case 'object': if (value === null)
                break;
            // fall through
            case 'function':
                if (doCache !== false)
                    return Codec.#objectLiteralCache.getOrInsertComputed(value, Codec.#createLiteral);
                return Codec.#objectLiteralCache.get(value) ?? Codec.#createLiteral(value);
        }
        if (doCache === true)
            return Codec.#valueLiteralCache.getOrInsertComputed(value, Codec.#createLiteral);
        return Codec.#valueLiteralCache.get(value) ?? Codec.#createLiteral(value);
    }

    public static isLiteral<T>(this: void, codec: Codec<T>): boolean {
        return Codec.#literalValue.has(codec.encoder);
    }

    static #createLiteral<T>(this: void, value: T): Codec<T> {
        const result = new Codec({
            test: v => Object.is(v, value),
            measure: () => 0,
            read: () => value,
            write: () => { }
        });
        Codec.#literalValue.set(result.encoder, value);
        return result;
    }

    public static unknown(options?: {
        includePrimitives?: true;
        codecs?: AnyCodec[];
        catchAll?: AnyCodec;
    } | {
        includePrimitives: false;
        codecs: AnyCodec[];
        catchAll?: AnyCodec;
    }): Codec<unknown> {
        const { codecs = [], includePrimitives = true } = options ?? {};
        const self = Codec.lazy(() => result);
        const allCodecs: AnyCodec[] = [
            ...codecs,
            ...includePrimitives ? [
                Codec.boolean,
                Codec.null,
                Codec.undefined,
                Codec.string,
                Codec.bigint,
                Codec.number,
                Codec.knownSymbol,
                Codec.date,
                Codec.temporal.instant,
                Codec.temporal.duration,
                Codec.temporal.plainDate,
                Codec.temporal.plainDateTime,
                Codec.temporal.plainMonthDay,
                Codec.temporal.plainTime,
                Codec.temporal.plainYearMonth,
                Codec.temporal.zonedDateTime,
                Codec.array(self),
                Codec.set(self),
                Codec.map(self, self),
                // This is a pretty wide codec, so it comes towards the end to allow more specific codecs to capture first.
                Codec.buffer,
                // Record works with everything except primitives (null, undefined, string, number, boolean, symbol, bigint, etc.)
                // so must come last to allow more specific codecs to capture first.
                Codec.record(
                    Codec.union([
                        Codec.string,
                        self.refine<symbol>(v => typeof v === 'symbol')
                    ]),
                    self
                ).refine(v => Reflect.getPrototypeOf(v) === Object.prototype)
            ] : []
        ];
        if (options?.catchAll !== undefined)
            allCodecs.push(options.catchAll);

        const result = Codec.union(allCodecs);
        return result;
    }

    public static enum<const T extends readonly unknown[]>(this: void, items: T): Codec<T[number]> {
        return Codec.union(items.map(v => Codec.literal(v)));
    }

    public static union<const Codecs extends readonly AnyCodec[]>(this: void, codecs: Codecs): CodecUnion<Codecs> {
        let encoders: AnyCodecEncoder[] = [];
        for (const codec of codecs) {
            const children = Codec.#unionEncoders.get(codec.encoder);
            if (children !== undefined)
                encoders.push(...children);
            else
                encoders.push(codec.encoder);
        }
        encoders = [...new Set(encoders)];
        // used as a cache key, needs to be unique per codec
        const findIndex = (v: unknown, ctx: CodecContext): number => encoders.findIndex(c => c.test(v, ctx));
        const result = new Codec({
            test: (v, ctx) => ctx.memoize(v, findIndex) !== -1,
            measure: (v, ctx) => {
                const index = ctx.memoize(v, findIndex);
                if (index === -1)
                    throw new Error(`Unknown union entry: ${String(v)}.`);
                return Codec.#size.measure(index, ctx) + encoders[index].measure(v, ctx);
            },
            read: (b, ctx) => {
                const index = Codec.#size.read(b, ctx);
                const encoder = encoders.at(index);
                if (encoder === undefined)
                    throw new Error(`Unknown union discriminator: ${index}.`);
                return encoder.read(b, ctx);
            },
            write: (v, b, ctx) => {
                const index = ctx.memoize(v, findIndex);
                if (index === -1)
                    throw new Error(`Unknown union entry: ${String(v)}.`);
                Codec.#size.write(index, b, ctx);
                encoders[index].write(v, b, ctx);
            }
        });
        Codec.#unionEncoders.set(result.encoder, encoders);
        return result as CodecUnion<Codecs>;
    }

    public static taggedUnion<
        const Key extends PropertyKey,
        const Codecs extends Record<string | symbol, ObjectCodec<object>>
    >(
        this: void,
        key: Key,
        codecs: Codecs
    ): CodecUnion<[{ [P in keyof Codecs]: ObjectCodec<Simplify<{ [K in Key]: P } & CodecType<Codecs[P]>>> }[keyof Codecs]]>
    public static taggedUnion<
        const Key extends PropertyKey,
        const Codecs extends ReadonlyArray<ObjectCodec<{ [P in Key]: unknown }>>
    >(
        this: void,
        key: Key,
        codecs: Codecs
    ): CodecUnion<Codecs>
    public static taggedUnion(this: void, key: PropertyKey, codecs: Array<ObjectCodec<Record<PropertyKey, unknown>>> | Record<string | symbol, ObjectCodec<Record<PropertyKey, unknown>>>): AnyCodec {
        if (!Array.isArray(codecs)) {
            const arr = [];
            for (const tag of Reflect.ownKeys(codecs)) {
                arr.push(Codec.intersect([
                    Codec.object({ [key]: Codec.literal(tag) }),
                    codecs[tag]
                ]));
            }
            codecs = arr;
        }

        const encoderMap = new ExactMap<unknown, Array<ObjectCodec<Record<PropertyKey, unknown>>>>();
        const newArr = (): never[] => [];
        for (const codec of codecs) {
            const config = Codec.#objectConfig.get(codec.encoder);
            const keyProp = config?.properties.find(p => p.key === key);
            const options = [];
            if (keyProp !== undefined) {
                if (Codec.#literalValue.has(keyProp.encoder))
                    options.push(Codec.#literalValue.get(keyProp.encoder));
                else {
                    for (const encoder of Codec.#unionEncoders.get(keyProp.encoder) ?? []) {
                        if (!Codec.#literalValue.has(encoder)) {
                            options.length = 0;
                            break;
                        }
                        options.push(Codec.#literalValue.get(encoder));
                    }
                }
            }
            if (options.length === 0)
                throw new Error(`Codec.taggedUnion(${String(key)}, [...]) requires that all codecs are Codec.object(...) and contain a '${String(key)}' property which is a Codec.literal(...) or Codec.enum(...).`);

            for (const option of options)
                encoderMap.getOrInsertComputed(option, newArr).push(codec);
        }
        const encoders = new ExactMap(encoderMap.entries().map(([k, v]) => [k, Codec.union(v).encoder]));
        const encoderIds = new Map(encoders.values().map((v, i) => [v, i]));
        const idEncoders = new Map(encoderIds.entries().map(x => [x[1], x[0]]));
        const result = new Codec<Record<PropertyKey, unknown>>({
            test: (v, ctx) => typeof v === 'object'
                && v !== null
                && encoders.get((v as Record<PropertyKey, unknown>)[key])?.test(v, ctx) === true,
            measure: (v, ctx) => {
                const encoder = encoders.get(v[key]);
                if (encoder === undefined)
                    throw new Error(`Unknown tagged union key: ${String(v[key])}.`);
                return Codec.#size.measure(encoderIds.get(encoder)!, ctx) + encoder.measure(v, ctx);
            },
            read: (b, ctx) => {
                const id = Codec.#size.read(b, ctx);
                const encoder = idEncoders.get(id);
                if (encoder === undefined)
                    throw new Error(`Unknown tagged union discriminator: ${id}.`);
                return encoder.read(b, ctx);
            },
            write: (v, b, ctx) => {
                const encoder = encoders.get(v[key]);
                if (encoder === undefined)

                    throw new Error(`Unknown tagged union key: ${String(v[key])}.`);
                Codec.#size.write(encoderIds.get(encoder)!, b, ctx);
                encoder.write(v, b, ctx);
            }
        });
        return result;
    }

    public static intersect<const Codecs extends readonly AnyObjectCodec[]>(this: void, inner: Codecs): CodecIntersection<Codecs> {
        const mergedProperties = new Map<PropertyKey, ObjectCodecProperty>();
        let strict = true;
        for (const codec of inner) {
            const config = Codec.#objectConfig.get(codec.encoder);
            if (config === undefined)
                throw new Error('Codec.intersect(...) only supports Codec.object(...) codecs.');

            strict &&= config.strict;
            for (const entry of config.properties) {
                const existing = mergedProperties.get(entry.key);
                if (existing === entry)
                    continue; // Same property inherited via a shared parent (e.g. diamond), safe to dedupe.
                if (existing !== undefined)
                    throw new Error(`Codec.intersect(...) found conflicting definitions for key '${String(entry.key)}'.`);
                mergedProperties.set(entry.key, entry);
            }
        }
        return Codec.#objectCore([...mergedProperties.values()], strict) as CodecIntersection<Codecs>;
    }

    public static isObject(this: void, codec: AnyCodec): codec is ObjectCodec<CodecShape> {
        return Codec.#objectConfig.has(codec.encoder);
    }

    public static strictObject<const S extends CodecShape>(this: void, shape: S): ObjectCodec<CodecShapeToType<S>> {
        return Codec.#shapeToObject(shape, true);
    }

    public static object<const S extends CodecShape>(this: void, shape: S): ObjectCodec<CodecShapeToType<S>> {
        return Codec.#shapeToObject(shape, false);
    }

    static readonly #omitted = Codec.literal(omitted);
    static #shapeToObject<const S extends CodecShape>(this: void, shape: S, strict: boolean): ObjectCodec<CodecShapeToType<S>> {
        if (Reflect.getPrototypeOf(shape) !== Object.prototype)
            throw new Error('Codec.object(...) only supports plain objects.');

        const keys = keysOf(shape);
        const entries = keys.map(key => {
            const field = shape[key];
            const optional = Codec.isOptional(field);
            return {
                key,
                encoder: optional ? Codec.union([Codec.#omitted, field]).encoder : field.encoder,
                optional
            };
        });

        return Codec.#objectCore(entries.toArray(), strict) as ObjectCodec<CodecShapeToType<S>>;
    }

    static #objectCore(this: void, properties: ObjectCodecProperty[], strict: boolean): AnyObjectCodec {
        const result = Codec.recursive<Record<PropertyKey, unknown>>({
            test: (v: Record<PropertyKey, unknown>, ctx) => {
                const keys = new Set(keysOf(v));
                for (const property of properties) {
                    if (!keys.delete(property.key) && !Reflect.has(v, property.key)) {
                        if (!property.optional)
                            return false;
                    } else if (!property.encoder.test(v[property.key], ctx)) {
                        return false;
                    }
                }
                return !strict || keys.size === 0;
            },
            measure: (v, ctx) => {
                const keys = new Set(keysOf(v));
                let result = 0;
                for (const property of properties) {
                    const exists = keys.delete(property.key) || Reflect.has(v, property.key);
                    if (!property.optional)
                        result += property.encoder.measure(v[property.key], ctx);
                    else
                        result += property.encoder.measure(exists ? v[property.key] : omitted, ctx);
                }
                return result;
            },
            create: () => ({}),
            populate: (v, b, ctx) => {
                for (const x of properties) {
                    let value = x.encoder.read(b, ctx);
                    if (value === omitted) {
                        if (x.optional)
                            continue;
                        value = undefined;
                    }

                    Reflect.defineProperty(v, x.key, {
                        value: value,
                        enumerable: true,
                        writable: true,
                        configurable: true
                    });
                }
            },
            write: (v, b, ctx) => {
                const keys = new Set(keysOf(v));
                for (const p of properties) {
                    if (keys.delete(p.key) || Reflect.has(v, p.key))
                        p.encoder.write(v[p.key], b, ctx);
                    else if (p.optional)
                        p.encoder.write(omitted, b, ctx);
                    else
                        throw new Error(`Value is missing property ${String(p.key)}.`);
                }
            }
        });
        Codec.#objectConfig.set(result.encoder, { strict, properties });
        return result as AnyObjectCodec;
    }

    public static nullable<T>(this: void, codec: Codec<T>): Codec<T | null> {
        return Codec.union([codec, Codec.null]);
    }

    public nullable(): Codec<T | null> {
        return Codec.nullable(this);
    }

    public static isOptional(this: void, value: AnyCodec): value is OptionalCodec<unknown> {
        return Codec.#optionalBrand.has(value.encoder);
    }

    public static optional<T>(this: void, codec: Codec<T>): OptionalCodec<T> {
        if (Codec.isOptional(codec))
            return codec;
        const result = Codec.union([codec, Codec.undefined]);
        Codec.#optionalBrand.set(result.encoder, true);
        return result as OptionalCodec<T>;
    }

    public optional(): OptionalCodec<T> {
        return Codec.optional(this);
    }

    public static collection<T extends object, E>(this: void, options: CollectionCodecOptions<T, E>): Codec<T> {
        const { create, getElements, count, measure, populate, testCollection, testElement, write } = options;
        return Codec.recursive({
            test: (v, ctx) => {
                if (!testCollection(v, ctx))
                    return false;
                let i = 0;
                for (const element of getElements(v as T))
                    if (!testElement(element, ctx, i++))
                        return false;
                return true;
            },
            measure: (v, ctx) => {
                let result = 0;
                if (typeof count === 'function')
                    result = Codec.#size.measure(count(v), ctx);
                let i = 0;
                for (const element of getElements(v))
                    result += measure(element, ctx, i++);
                return result;
            },
            create: () => create(),
            populate: (v, b, ctx) => {
                const elements = typeof count === 'number' ? count : Codec.#size.read(b, ctx);
                for (let i = 0; i < elements; i++)
                    populate(v, b, ctx, i);
            },
            write: (v, b, ctx) => {
                if (typeof count === 'function')
                    Codec.#size.write(count(v), b, ctx);
                let i = 0;
                for (const element of getElements(v))
                    write(element, b, ctx, i++);
            }
        });
    }

    public static record<K extends string | symbol, V>(
        key: Codec<K>,
        value: Codec<V>
    ): Codec<Record<K, V>> {
        const k = key.encoder;
        const v = value.encoder;
        return Codec.collection<Record<K, V>, [K, V]>({
            getElements: elementsOf,
            testCollection: () => true,
            testElement: (e: [K, V], ctx) => k.test(e[0], ctx) && v.test(e[1], ctx),
            measure: (e, ctx) => k.measure(e[0], ctx) + v.measure(e[1], ctx),
            create: () => ({}) as Record<K, V>,
            count: r => keysOf(r).reduce(p => p + 1, 0),
            populate: (r, b, ctx) => Object.defineProperty(r, k.read(b, ctx), {
                value: v.read(b, ctx),
                writable: true,
                configurable: true,
                enumerable: true
            }),
            write: (e, b, ctx) => {
                k.write(e[0], b, ctx);
                v.write(e[1], b, ctx);
            }
        });
    }

    public static array<T>(this: void, codec: Codec<T>): Codec<T[]> {
        const encoder = codec.encoder;
        return Codec.collection<T[], T>({
            getElements: v => v,
            testCollection: v => Array.isArray(v),
            testElement: encoder.test,
            measure: (e, ctx) => encoder.measure(e, ctx),
            create: () => [],
            count: v => v.length,
            populate: (v, b, ctx) => v.push(encoder.read(b, ctx)),
            write: (e, b, ctx) => encoder.write(e, b, ctx)
        });
    }

    public array(): Codec<T[]> {
        return Codec.array(this);
    }

    public static readonlyArray<T>(this: void, codec: Codec<T>): Codec<readonly T[]> {
        return Codec.array(codec);
    }

    public readonlyArray(): Codec<readonly T[]> {
        return Codec.readonlyArray(this);
    }

    public static set<T>(this: void, codec: Codec<T>): Codec<Set<T>> {
        const encoder = codec.encoder;
        return Codec.collection<Set<T>, T>({
            getElements: v => v,
            testCollection: v => v instanceof Set,
            testElement: encoder.test,
            measure: (e, ctx) => encoder.measure(e, ctx),
            create: () => new Set<T>(),
            count: v => v.size,
            populate: (v, b, ctx) => v.add(encoder.read(b, ctx)),
            write: (e, b, ctx) => encoder.write(e, b, ctx)
        });
    }

    public set(): Codec<Set<T>> {
        return Codec.set(this);
    }

    public static readonlySet<T>(this: void, codec: Codec<T>): Codec<ReadonlySet<T>> {
        return Codec.set(codec);
    }

    public readonlySet(): Codec<ReadonlySet<T>> {
        return Codec.readonlySet(this);
    }

    public static map<K, V>(this: void, key: Codec<K>, value: Codec<V>): Codec<Map<K, V>> {
        const ke = key.encoder;
        const ve = value.encoder;
        return Codec.collection<Map<K, V>, [K, V]>({
            getElements: v => v,
            testCollection: v => v instanceof Map,
            testElement: ([k, v], ctx) => ke.test(k, ctx) && ve.test(v, ctx),
            measure: ([k, v], ctx) => ke.measure(k, ctx) + ve.measure(v, ctx),
            create: () => new Map<K, V>(),
            count: v => v.size,
            populate: (v, b, ctx) => v.set(ke.read(b, ctx), ve.read(b, ctx)),
            write: ([k, v], b, ctx) => {
                ke.write(k, b, ctx);
                ve.write(v, b, ctx);
            }
        });
    }

    public static readonlyMap<K, V>(this: void, key: Codec<K>, value: Codec<V>): Codec<ReadonlyMap<K, V>> {
        return Codec.map(key, value);
    }

    public static tuple<const T extends readonly unknown[]>(this: void, tuple: readonly [...{ [P in keyof T]: Codec<T[P]> }]): Codec<readonly [...T]> {
        const encoders = tuple.map(c => c.encoder);
        const size = encoders.length;
        return Codec.collection<[...T], T[number]>({
            getElements: v => v,
            testCollection: v => Array.isArray(v) && v.length === size,
            testElement: (e, ctx, i) => encoders[i].test(e, ctx),
            measure: (e, ctx, i) => encoders[i].measure(e, ctx),
            create: () => Array.from({ length: size }) as [...T],
            count: size,
            populate: (v, b, ctx, i) => v[i] = encoders[i].read(b, ctx),
            write: (e, b, ctx, i) => encoders[i].write(e, b, ctx)
        });
    }

    static #fixedIntCodec(bytes: number, signed: boolean): Codec<number> {
        type MethodName<N extends number = number> = `${'get' | 'set'}${'Uint' | 'Int'}${N}`;
        const bitCount = (8 * bytes) as (keyof DataView & MethodName) extends MethodName<infer R> ? R : never;
        const intKind = signed ? 'Int' : 'Uint' as const;
        const get = `get${intKind}${bitCount}` as const;
        const set = `set${intKind}${bitCount}` as const;
        const [min, max] = calcIntRange(bytes, signed);
        return new Codec<number>({
            test: v => typeof v === 'number' && Number.isInteger(v) && v >= min && v < max && !Object.is(v, -0),
            measure: () => bytes,
            read: b => b.takeView(bytes)[get](0, false),
            write: (v, b) => b.takeView(bytes)[set](0, v, false)
        });
    }
    static #fixedBigIntCodec(bytes: number, signed: boolean): Codec<bigint> {
        type MethodName<N extends number = number> = `${'get' | 'set'}Big${'Uint' | 'Int'}${N}`;
        const bitCount = (8 * bytes) as (keyof DataView & MethodName) extends MethodName<infer R> ? R : never;
        const intKind = signed ? 'Int' : 'Uint' as const;
        const get = `getBig${intKind}${bitCount}` as const;
        const set = `setBig${intKind}${bitCount}` as const;
        const [min, max] = calcIntRange(BigInt(bytes), signed);
        return new Codec<bigint>({
            test: v => typeof v === 'bigint' && v >= min && v < max,
            measure: () => bytes,
            read: b => b.takeView(bytes)[get](0, false),
            write: (v, b) => b.takeView(bytes)[set](0, v, false)
        });
    }
    static #fixedFloatCodec(bytes: number): Codec<number> {
        type MethodName<N extends number = number> = `${'get' | 'set'}Float${N}`;
        const bitCount = (8 * bytes) as (keyof DataView & MethodName) extends MethodName<infer R> ? R : never;
        const get = `getFloat${bitCount}` as const;
        const set = `setFloat${bitCount}` as const;
        return new Codec<number>({
            test: v => typeof v === 'number',
            measure: () => bytes,
            read: b => b.takeView(bytes)[get](0, false),
            write: (v, b) => b.takeView(bytes)[set](0, v, false)
        });
    }

    static readonly #classCodecData: Codec<ClassCodecData> = Codec.union([
        Codec.string,
        Codec.number,
        Codec.boolean,
        Codec.bigint,
        Codec.undefined,
        Codec.null,
        Codec.array<ClassCodecData>(Codec.lazy(() => Codec.#classCodecData)),
        Codec.record<string, ClassCodecData>(Codec.string, Codec.lazy(() => Codec.#classCodecData))
    ]);
}

function calcIntRange<N extends number | bigint>(bytes: N, signed: boolean): [min: N, max: N]
function calcIntRange(bytes: bigint, signed: boolean): [min: bigint, max: bigint] {
    const zero = bytes - bytes;
    if (bytes === zero)
        throw new Error('Bytes must be positive');
    const one = bytes / bytes;
    if (bytes % one !== zero)
        throw new Error('Bytes must be an integer');
    const two = one + one;
    const eight = two ** (two + one);
    const bits = eight * bytes;
    const range = two ** (bits - one);
    const mid = signed ? zero : range;
    return [mid - range, mid + range];
}

declare const codecKind: unique symbol;
export interface OptionalCodec<T> extends Codec<T | undefined> {
    readonly [codecKind]: 'optional';
}

export interface ObjectCodec<T extends object> extends Codec<T> {
    readonly [codecKind]: 'object';
}

export interface LooseObjectCodec<T> extends ObjectCodec<Simplify<T & { [key: PropertyKey]: unknown; }>> {
}

export type CodecType<C extends AnyCodec> = C extends Codec<infer R> ? R : never;
export type CodecUnion<Codecs extends readonly AnyCodec[]> = Codec<CodecType<Codecs[number]>>;
export type CodecIntersection<Codecs extends readonly AnyObjectCodec[]> = ObjectCodec<IntersectCodecs<Codecs>>
export type CodecShape = Record<string | symbol, AnyCodec>;

type OptionalKeys<S extends CodecShape> = {
    [K in keyof S]: S[K] extends OptionalCodec<infer _> ? K : never
}[keyof S];
type RequiredKeys<S extends CodecShape> = Exclude<keyof S, OptionalKeys<S>>;
type Simplify<T> = { [P in keyof T]: T[P] } & {};
type CodecShapeToType<S extends CodecShape> = Simplify<
    & { [K in RequiredKeys<S>]: CodecType<S[K]> }
    & { [K in OptionalKeys<S>]?: CodecType<S[K]> }
>;
type UnionToIntersection<U> =
    (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void ? I : never;
type IntersectCodecs<Cs extends readonly AnyObjectCodec[]> = Simplify<UnionToIntersection<CodecType<Cs[number]>>>;

export class ByteCursor {
    readonly #data: Uint8Array;
    readonly #end: number;
    #offset: number;

    public get remain(): number {
        return this.#end - this.#offset;
    }

    public constructor(data: ArrayBufferView) {
        this.#data = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        this.#offset = 0;
        this.#end = data.byteLength;
    }

    #assertRemain(count: number): void {
        if (this.#offset + count > this.#end)
            throw new RangeError('Access overflowed the bounds of the buffer.');
    }

    public takeByte(): number {
        this.#assertRemain(1);
        return this.#data[this.#offset++];
    }

    public pushByte(value: number): number {
        this.#assertRemain(1);
        return this.#data[this.#offset++] = value;
    }

    public takeRaw(byteCount: number): Uint8Array {
        this.#assertRemain(byteCount);
        const start = this.#offset;
        this.#offset += byteCount;
        return this.#data.subarray(start, this.#offset);
    }

    public takeView(byteCount: number): DataView {
        const view = this.takeRaw(byteCount);
        return new DataView(view.buffer, view.byteOffset, view.byteLength);
    }
}

const jsonStringify = (v: unknown): string => JSON.stringify(v);

interface RecursionSlot {
    value: undefined | object;
}

export class CodecContext {
    readonly #cache = new Map<object, ExactMap<unknown, unknown>>();

    /**
     * Caches the result of a computation against an `encoder`, `input` and a `compute` callback.
     *
     * `id` can additionally be specified to be used in place of `compute` in the cache key.
     * You must supply an `id` if `compute` is going to be a different instance on each iteration. If you
     * dont then every call will get a different `compute`, and so will resolve to a different cache key and
     * allocate a new cache record.
     * @param encoder The encoder to cache the operation against.
     * @param input The input value to cache the operation against.
     * @param compute The callback to perform the operation, and also part of the cache key if `id` is omitted.
     * @param cacheKey The key to cache the operation against. If this is omitted then the compute callback is used.
     * @returns The cached result of calling `compute(input, this)`
     */
    public memoize<In, Out>(input: In, compute: (input: In, ctx: this) => Out, cacheKey?: NonNullable<unknown>): Out {
        return this.#cache
            .getOrInsertComputed(cacheKey ?? compute, () => new ExactMap())
            .getOrInsertComputed(input, () => compute(input, this)) as Out;
    }
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

function splitInt64(value: number): [high: number, low: number] {
    return [Math.floor(value / 2 ** 32), value >>> 0];
}

function* keysOf<T extends object>(value: T): Generator<(string | symbol) & keyof T> {
    const keys = Reflect.ownKeys(value) as Array<(string | symbol) & keyof T>;
    for (const key of keys)
        if (Reflect.getOwnPropertyDescriptor(value, key)?.enumerable !== false)
            yield key;
}
function* elementsOf<T extends object>(value: T): Generator<[(string | symbol) & keyof T, T[(string | symbol) & keyof T]]> {
    const keys = Reflect.ownKeys(value) as Array<(string | symbol) & keyof T>;
    for (const key of keys)
        if (Reflect.getOwnPropertyDescriptor(value, key)?.enumerable !== false)
            yield [key, value[key]];
}

const bigUtil = Object.freeze({
    abs(value: bigint): bigint {
        return value < 0n ? -value : value;
    },
    byteCount(value: bigint): number {
        value = bigUtil.abs(value);
        return value === 0n
            ? 0
            : value.toString(16).length + 1 >> 1;
    }
});

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function makeExactMap() {
    return class ExactMap<K, V> implements Map<K, V> {
        static readonly #negZero = Symbol('-0');
        readonly #map: Map<K, V>;

        public readonly [Symbol.toStringTag]: string = 'ExactMap';
        public get size(): number {
            return this.#map.size;
        }

        public constructor(source?: Iterable<[K, V]> | null) {
            if (source === null || source === undefined)
                this.#map = new Map();
            else
                this.#map = new Map(Iterator.from(source).map(x => [this.#getKey(x[0]), x[1]]));
        }

        #getKey(value: K): K {
            return Object.is(value, -0) ? ExactMap.#negZero as K : value;
        }

        #fromKey(value: K): K {
            return value === ExactMap.#negZero ? -0 as K : value;
        }

        public clear(): void {
            this.#map.clear();
        }

        public delete(key: K): boolean {
            return this.#map.delete(this.#getKey(key));
        }

        public forEach(callbackfn: (value: V, key: K, map: Map<K, V>) => void, thisArg?: unknown): void {
            this.#map.forEach((v, k) => callbackfn.call(thisArg, v, this.#fromKey(k), this));
        }

        public get(key: K): V | undefined {
            return this.#map.get(this.#getKey(key));
        }

        public has(key: K): boolean {
            return this.#map.has(this.#getKey(key));
        }

        public set(key: K, value: V): this {
            this.#map.set(this.#getKey(key), value);
            return this;
        }

        public entries(): MapIterator<[K, V]> {
            return this.#map.entries().map(x => [this.#fromKey(x[0]), x[1]]);
        }

        public keys(): MapIterator<K> {
            return this.#map.keys().map(this.#fromKey);
        }

        public values(): MapIterator<V> {
            return this.#map.values();
        }

        public getOrInsert(key: K, defaultValue: V): V {
            return this.#map.getOrInsert(this.#getKey(key), defaultValue);
        }

        public getOrInsertComputed(key: K, callback: (key: K) => V): V {
            return this.#map.getOrInsertComputed(this.#getKey(key), callback.bind(undefined, key));
        }

        public [Symbol.iterator](): MapIterator<[K, V]> {
            return this.entries();
        }
    };
}
