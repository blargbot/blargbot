import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { ObjectCodec } from './index.js';
import { ByteCursor, Codec, CodecContext } from './index.js';

const u8 = (...values: number[]): Uint8Array => Uint8Array.from(values);
const bad = <T>(value: unknown): T => value as T;
const mismatchError = /Value does not match this codec/;

function roundtrip<T>(codec: Codec<T>, value: T): T {
    return codec.decode(codec.encode(value));
}

function createRandom(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = a + 0x6D2B79F5 >>> 0;
        let t = a;
        t = Math.imul(t ^ t >>> 15, t | 1);
        t ^= t + Math.imul(t ^ t >>> 7, t | 61);
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}

function randomBigInt(rand: () => number, maxBytes: number): bigint {
    const bytes = 1 + Math.floor(rand() * maxBytes);
    let value = 0n;
    for (let i = 0; i < bytes; i++)
        value = value << 8n | BigInt(Math.floor(rand() * 256));
    return rand() < 0.5 ? -value : value;
}

await describe('ByteCursor', async () => {
    await it('reports the number of remaining bytes', () => {
        const cursor = new ByteCursor(u8(1, 2, 3));
        assert.equal(cursor.remain, 3);
        cursor.takeByte();
        assert.equal(cursor.remain, 2);
    });

    await it('reads bytes sequentially', () => {
        const cursor = new ByteCursor(u8(10, 20, 30));
        assert.equal(cursor.takeByte(), 10);
        assert.equal(cursor.takeByte(), 20);
        assert.equal(cursor.takeByte(), 30);
        assert.equal(cursor.remain, 0);
    });

    await it('respects the byteOffset and byteLength of the supplied view', () => {
        const backing = u8(9, 9, 1, 2, 9);
        const cursor = new ByteCursor(backing.subarray(2, 4));
        assert.equal(cursor.remain, 2);
        assert.equal(cursor.takeByte(), 1);
        assert.equal(cursor.takeByte(), 2);
        assert.throws(() => cursor.takeByte(), RangeError);
    });

    await it('accepts any ArrayBufferView', () => {
        const cursor = new ByteCursor(new DataView(u8(5, 6).buffer));
        assert.equal(cursor.takeByte(), 5);
        assert.equal(cursor.takeByte(), 6);
    });

    await it('pushByte writes into the backing buffer and returns the value', () => {
        const backing = new Uint8Array(2);
        const cursor = new ByteCursor(backing);
        assert.equal(cursor.pushByte(7), 7);
        assert.equal(cursor.pushByte(8), 8);
        assert.deepEqual(backing, u8(7, 8));
        assert.equal(cursor.remain, 0);
    });

    await it('takeRaw returns a window over the backing buffer', () => {
        const backing = u8(1, 2, 3, 4);
        const cursor = new ByteCursor(backing);
        cursor.takeByte();
        const raw = cursor.takeRaw(2);
        assert.deepEqual(raw, u8(2, 3));
        raw[0] = 99;
        assert.equal(backing[1], 99);
        assert.equal(cursor.remain, 1);
    });

    await it('takeRaw(0) returns an empty array and does not advance', () => {
        const cursor = new ByteCursor(u8(1));
        assert.equal(cursor.takeRaw(0).length, 0);
        assert.equal(cursor.remain, 1);
    });

    await it('takeView returns a big-endian friendly DataView over the region', () => {
        const cursor = new ByteCursor(u8(0, 1, 2, 3));
        cursor.takeByte();
        const view = cursor.takeView(2);
        assert.equal(view.byteLength, 2);
        assert.equal(view.getUint16(0), 0x0102);
        assert.equal(cursor.remain, 1);
    });

    await it('throws a RangeError when reading or writing past the end', () => {
        const cursor = new ByteCursor(u8(1));
        assert.throws(() => cursor.takeRaw(2), RangeError);
        assert.throws(() => cursor.takeView(2), RangeError);
        cursor.takeByte();
        assert.throws(() => cursor.takeByte(), RangeError);
        assert.throws(() => cursor.pushByte(1), RangeError);
    });

    await it('does not advance when an access fails', () => {
        const cursor = new ByteCursor(u8(1, 2));
        assert.throws(() => cursor.takeRaw(3), RangeError);
        assert.equal(cursor.remain, 2);
    });

    await it('cannot read beyond the end of a sub-view even if the backing buffer is larger', () => {
        const cursor = new ByteCursor(u8(1, 2, 3, 4, 5).subarray(0, 2));
        assert.throws(() => cursor.takeRaw(3), RangeError);
    });

    await it('takeView writes through to the backing buffer', () => {
        const backing = new Uint8Array(4);
        const cursor = new ByteCursor(backing);
        cursor.takeByte();
        cursor.takeView(2).setUint16(0, 0xABCD);
        assert.deepEqual(backing, u8(0, 0xAB, 0xCD, 0));
    });

    await it('takeView(0) returns an empty view and does not advance', () => {
        const cursor = new ByteCursor(u8(1));
        assert.equal(cursor.takeView(0).byteLength, 0);
        assert.equal(cursor.remain, 1);
    });
});

await describe('CodecContext.memoize', async () => {
    await it('computes once per encoder/input/compute triple', () => {
        const ctx = new CodecContext();
        let calls = 0;
        const compute = (v: number): number => {
            calls++;
            return v * 2;
        };
        assert.equal(ctx.memoize(4, compute), 8);
        assert.equal(ctx.memoize(4, compute), 8);
        assert.equal(calls, 1);
    });

    await it('passes the input and the context to compute', () => {
        const ctx = new CodecContext();
        let seen: unknown[] = [];
        ctx.memoize('in', (...args) => {
            seen = args;
            return 0;
        });
        assert.deepEqual(seen, ['in', ctx]);
    });

    await it('caches different inputs separately', () => {
        const ctx = new CodecContext();
        const compute = (v: number): number => v + 1;
        assert.equal(ctx.memoize(1, compute), 2);
        assert.equal(ctx.memoize(2, compute), 3);
    });

    await it('treats different compute callbacks as different cache entries when no id is given', () => {
        const ctx = new CodecContext();
        assert.equal(ctx.memoize(1, () => 'a'), 'a');
        assert.equal(ctx.memoize(1, () => 'b'), 'b');
    });

    await it('uses the id in place of the compute callback when supplied', () => {
        const ctx = new CodecContext();
        assert.equal(ctx.memoize(1, () => 'a', 'shared'), 'a');
        assert.equal(ctx.memoize(1, () => 'b', 'shared'), 'a');
        assert.equal(ctx.memoize(1, () => 'c', 'other'), 'c');
    });

    await it('distinguishes 0 from -0', () => {
        const ctx = new CodecContext();
        const compute = (v: number): string => Object.is(v, -0) ? 'negative' : 'positive';
        assert.equal(ctx.memoize(0, compute), 'positive');
        assert.equal(ctx.memoize(-0, compute), 'negative');
    });

    await it('caches objects by identity', () => {
        const ctx = new CodecContext();
        let calls = 0;
        const compute = (): number => ++calls;
        const a = {};
        const b = {};
        ctx.memoize(a, compute);
        ctx.memoize(a, compute);
        ctx.memoize(b, compute);
        assert.equal(calls, 2);
    });

    await it('caches results that are undefined or falsy', () => {
        const ctx = new CodecContext();
        let undefinedCalls = 0;
        let zeroCalls = 0;
        const returnsUndefined = (): undefined => {
            undefinedCalls++;
            return undefined;
        };
        const returnsZero = (): number => {
            zeroCalls++;
            return 0;
        };
        assert.equal(ctx.memoize('x', returnsUndefined), undefined);
        assert.equal(ctx.memoize('x', returnsUndefined), undefined);
        assert.equal(ctx.memoize('x', returnsZero), 0);
        assert.equal(ctx.memoize('x', returnsZero), 0);
        assert.equal(undefinedCalls, 1);
        assert.equal(zeroCalls, 1);
    });

    await it('treats NaN as a single key', () => {
        const ctx = new CodecContext();
        let calls = 0;
        const compute = (): number => ++calls;
        ctx.memoize(NaN, compute);
        ctx.memoize(NaN, compute);
        assert.equal(calls, 1);
    });

    await it('does not share results between contexts', () => {
        let calls = 0;
        const compute = (): number => ++calls;
        new CodecContext().memoize(1, compute);
        new CodecContext().memoize(1, compute);
        assert.equal(calls, 2);
    });

    await it('supports object ids', () => {
        const ctx = new CodecContext();
        const id = {};
        assert.equal(ctx.memoize(1, () => 'a', id), 'a');
        assert.equal(ctx.memoize(1, () => 'b', id), 'a');
        assert.equal(ctx.memoize(1, () => 'c', {}), 'c');
    });
});

await describe('Codec encode/decode basics', async () => {
    await it('exposes the encoder it was constructed with', () => {
        const encoder = Codec.string.encoder;
        assert.equal(new Codec(encoder).encoder, encoder);
    });

    await it('encode throws when the value does not match', () => {
        assert.throws(() => Codec.string.encode(bad(1)), mismatchError);
    });

    await it('encode returns a Uint8Array of exactly the measured length', () => {
        const result = Codec.string.encode('abc');
        assert.ok(result instanceof Uint8Array);
        assert.equal(result.length, 4);
    });

    await it('decode throws when the buffer is not exhausted', () => {
        assert.throws(() => Codec.uint8.decode(u8(1, 2)), /Buffer was not exhausted/);
    });

    await it('decode throws a RangeError when the buffer is truncated', () => {
        assert.throws(() => Codec.uint32.decode(u8(1, 2)), RangeError);
        assert.throws(() => Codec.uint8.decode(u8()), RangeError);
        assert.throws(() => Codec.string.decode(u8(5, 0x61)), RangeError);
    });

    await it('decode accepts Buffers, DataViews and offset sub-arrays', () => {
        assert.equal(Codec.string.decode(Buffer.from([1, 0x61])), 'a');
        assert.equal(Codec.string.decode(new DataView(u8(1, 0x61).buffer)), 'a');
        assert.equal(Codec.string.decode(u8(9, 9, 1, 0x61, 9).subarray(2, 4)), 'a');
    });
});

await describe('Codec.void', async () => {
    await it('accepts anything and encodes to zero bytes', () => {
        assert.equal(Codec.void.encode('anything' as never).length, 0);
        assert.equal(Codec.void.encode(undefined).length, 0);
    });

    await it('decodes to undefined', () => {
        assert.equal(Codec.void.decode(u8()), undefined);
    });
});

await describe('Codec.literal and singleton literals', async () => {
    await it('encodes literals as zero bytes', () => {
        assert.equal(Codec.literal('a').encode('a').length, 0);
        assert.equal(Codec.literal(42).encode(42).length, 0);
    });

    await it('decodes literals from an empty buffer', () => {
        assert.equal(Codec.literal('a').decode(u8()), 'a');
        assert.equal(Codec.literal(42).decode(u8()), 42);
    });

    await it('rejects values other than the literal', () => {
        assert.throws(() => Codec.literal('a').encode(bad('b')), mismatchError);
        assert.throws(() => Codec.literal(1).encode(bad('1')), mismatchError);
    });

    await it('uses Object.is semantics (NaN matches NaN, 0 does not match -0)', () => {
        assert.equal(Codec.literal(NaN).encode(NaN).length, 0);
        assert.throws(() => Codec.literal(0).encode(-0), mismatchError);
        assert.equal(Codec.literal(-0).encode(-0).length, 0);
        assert.throws(() => Codec.literal(-0).encode(0), mismatchError);
        assert.ok(Object.is(Codec.literal(-0).decode(u8()), -0));
    });

    await it('matches object literals by identity and caches the codec per object', () => {
        const obj = { a: 1 };
        const codec = Codec.literal(obj);
        assert.equal(Codec.literal(obj), codec);
        assert.equal(codec.encode(obj).length, 0);
        assert.throws(() => codec.encode({ a: 1 }), mismatchError);
        assert.equal(codec.decode(u8()), obj);
        assert.notEqual(Codec.literal({ a: 1 }), codec);
    });

    await it('provides pre-registered singleton codecs', () => {
        assert.equal(Codec.undefined.decode(u8()), undefined);
        assert.equal(Codec.null.decode(u8()), null);
        assert.equal(Codec.true.decode(u8()), true);
        assert.equal(Codec.false.decode(u8()), false);
    });

    await it('returns the pre-registered instance for matching literals', () => {
        assert.equal(Codec.literal(undefined), Codec.undefined);
        assert.equal(Codec.literal(null), Codec.null);
        assert.equal(Codec.literal(true), Codec.true);
        assert.equal(Codec.literal(false), Codec.false);
    });

    await it('caches objects & function literals by default', () => {
        const sentinel = {};
        assert.equal(Codec.literal(sentinel), Codec.literal(sentinel));
        assert.equal(Codec.literal(globalThis), Codec.literal(globalThis));
        assert.equal(Codec.literal(Date), Codec.literal(Date));
        assert.equal(Codec.literal(test), Codec.literal(test));
        function test(): void { }
    });

    await it('does not cache new primitive literals by default', () => {
        assert.notEqual(Codec.literal('abc'), Codec.literal('abc'));
        assert.notEqual(Codec.literal(1), Codec.literal(1));
        assert.notEqual(Codec.literal(0), Codec.literal(0));
        assert.notEqual(Codec.literal(-0), Codec.literal(-0));
        assert.notEqual(Codec.literal(10n), Codec.literal(10n));
        assert.notEqual(Codec.literal(Symbol.iterator), Codec.literal(Symbol.iterator));
        assert.equal(Codec.literal(null), Codec.literal(null));
        assert.equal(Codec.literal(undefined), Codec.literal(undefined));
        assert.equal(Codec.literal(true), Codec.literal(true));
        assert.equal(Codec.literal(false), Codec.literal(false));
    });

    await it('does cache primitve literals when told to', () => {
        assert.equal(Codec.literal('abc', { cache: true }), Codec.literal('abc'));
        assert.equal(Codec.literal(1, { cache: true }), Codec.literal(1));
        assert.equal(Codec.literal(0, { cache: true }), Codec.literal(0));
        assert.equal(Codec.literal(-0, { cache: true }), Codec.literal(-0));
        assert.notEqual(Codec.literal(-0), Codec.literal(0));
        assert.equal(Codec.literal(10n, { cache: true }), Codec.literal(10n));
        assert.equal(Codec.literal(Symbol.iterator, { cache: true }), Codec.literal(Symbol.iterator));
    });

    await it('supports bigint and symbol literals', () => {
        const sym = Symbol('literal');
        assert.equal(Codec.literal(10n).encode(10n).length, 0);
        assert.equal(Codec.literal(10n).decode(u8()), 10n);
        assert.throws(() => Codec.literal(10n).encode(bad(11n)), mismatchError);
        assert.equal(Codec.literal(sym).decode(u8()), sym);
        assert.throws(() => Codec.literal(sym).encode(bad(Symbol('literal'))), mismatchError);
    });

    await it('cache: false on an object returns an existing cached codec, otherwise a fresh uncached one', () => {
        const target = {};
        const first = Codec.literal(target, { cache: false });
        const second = Codec.literal(target, { cache: false });
        assert.notEqual(first, second);

        const cached = Codec.literal(target);
        assert.equal(Codec.literal(target, { cache: false }), cached);
        assert.equal(Codec.literal(target), cached);
    });

    await it('cache: false on a primitive returns an existing cached codec', () => {
        const explicit = Codec.literal('literal-cache-false-test', { cache: true });
        assert.equal(Codec.literal('literal-cache-false-test', { cache: false }), explicit);
        assert.equal(Codec.literal('literal-cache-false-test'), explicit);
    });

    await it('cache: false on an uncached primitive creates a new codec each time', () => {
        assert.notEqual(
            Codec.literal('literal-never-cached', { cache: false }),
            Codec.literal('literal-never-cached', { cache: false })
        );
    });
});

await describe('Codec.boolean', async () => {
    await it('encodes true/false as a single byte', () => {
        assert.deepEqual(Codec.boolean.encode(true), u8(1));
        assert.deepEqual(Codec.boolean.encode(false), u8(0));
    });

    await it('round trips', () => {
        assert.equal(roundtrip(Codec.boolean, true), true);
        assert.equal(roundtrip(Codec.boolean, false), false);
    });

    await it('decodes any non-zero byte as true', () => {
        assert.equal(Codec.boolean.decode(u8(2)), true);
        assert.equal(Codec.boolean.decode(u8(255)), true);
    });

    await it('rejects non-booleans', () => {
        assert.throws(() => Codec.boolean.encode(bad(1)), mismatchError);
        assert.throws(() => Codec.boolean.encode(bad('true')), mismatchError);
    });
});

await describe('Fixed width integer codecs', async () => {
    const cases = [
        { name: 'int8', codec: Codec.int8, bytes: 1, min: -(2 ** 7), max: 2 ** 7 - 1 },
        { name: 'uint8', codec: Codec.uint8, bytes: 1, min: 0, max: 2 ** 8 - 1 },
        { name: 'int16', codec: Codec.int16, bytes: 2, min: -(2 ** 15), max: 2 ** 15 - 1 },
        { name: 'uint16', codec: Codec.uint16, bytes: 2, min: 0, max: 2 ** 16 - 1 },
        { name: 'int32', codec: Codec.int32, bytes: 4, min: -(2 ** 31), max: 2 ** 31 - 1 },
        { name: 'uint32', codec: Codec.uint32, bytes: 4, min: 0, max: 2 ** 32 - 1 }
    ];

    for (const { name, codec, bytes, min, max } of cases) {
        await describe(name, async () => {
            await it('encodes to the expected width', () => {
                assert.equal(codec.encode(0).length, bytes);
            });

            await it('round trips the min, max and zero', () => {
                assert.equal(roundtrip(codec, min), min);
                assert.equal(roundtrip(codec, max), max);
                assert.equal(roundtrip(codec, 0), 0);
                assert.equal(roundtrip(codec, 1), 1);
            });

            await it('rejects values just outside the range', () => {
                assert.throws(() => codec.encode(max + 1), mismatchError);
                assert.throws(() => codec.encode(min - 1), mismatchError);
            });

            await it('rejects non-integers, NaN, Infinity, -0 and non-numbers', () => {
                assert.throws(() => codec.encode(1.5), mismatchError);
                assert.throws(() => codec.encode(NaN), mismatchError);
                assert.throws(() => codec.encode(Infinity), mismatchError);
                assert.throws(() => codec.encode(-0), mismatchError);
                assert.throws(() => codec.encode(bad('1')), mismatchError);
                assert.throws(() => codec.encode(bad(1n)), mismatchError);
            });
        });
    }

    await it('uses big-endian byte order', () => {
        assert.deepEqual(Codec.uint16.encode(0x0102), u8(0x01, 0x02));
        assert.deepEqual(Codec.uint32.encode(0x01020304), u8(1, 2, 3, 4));
    });

    await it('uses two\'s complement for signed values', () => {
        assert.deepEqual(Codec.int8.encode(-1), u8(0xFF));
        assert.deepEqual(Codec.int8.encode(-128), u8(0x80));
        assert.deepEqual(Codec.int16.encode(-2), u8(0xFF, 0xFE));
        assert.deepEqual(Codec.int32.encode(-1), u8(0xFF, 0xFF, 0xFF, 0xFF));
    });
});

await describe('Fixed width bigint codecs', async () => {
    await it('int64 encodes 8 big-endian two\'s complement bytes', () => {
        assert.equal(Codec.int64.encode(0n).length, 8);
        assert.deepEqual(Codec.int64.encode(-1n), u8(255, 255, 255, 255, 255, 255, 255, 255));
        assert.deepEqual(Codec.int64.encode(1n), u8(0, 0, 0, 0, 0, 0, 0, 1));
    });

    await it('uint64 encodes 8 big-endian bytes', () => {
        assert.deepEqual(Codec.uint64.encode(0x0102030405060708n), u8(1, 2, 3, 4, 5, 6, 7, 8));
    });

    await it('int64 round trips its limits and enforces them', () => {
        const min = -(2n ** 63n);
        const max = 2n ** 63n - 1n;
        assert.equal(roundtrip(Codec.int64, min), min);
        assert.equal(roundtrip(Codec.int64, max), max);
        assert.throws(() => Codec.int64.encode(max + 1n), mismatchError);
        assert.throws(() => Codec.int64.encode(min - 1n), mismatchError);
    });

    await it('uint64 round trips its limits and enforces them', () => {
        const max = 2n ** 64n - 1n;
        assert.equal(roundtrip(Codec.uint64, 0n), 0n);
        assert.equal(roundtrip(Codec.uint64, max), max);
        assert.throws(() => Codec.uint64.encode(max + 1n), mismatchError);
        assert.throws(() => Codec.uint64.encode(-1n), mismatchError);
    });

    await it('rejects non-bigint values', () => {
        assert.throws(() => Codec.int64.encode(bad(1)), mismatchError);
        assert.throws(() => Codec.uint64.encode(bad('1')), mismatchError);
    });
});

await describe('Float codecs', async () => {
    await it('encode to their natural widths', () => {
        assert.equal(Codec.float16.encode(1).length, 2);
        assert.equal(Codec.float32.encode(1).length, 4);
        assert.equal(Codec.float64.encode(1).length, 8);
    });

    await it('use big-endian IEEE 754 layouts', () => {
        assert.deepEqual(Codec.float16.encode(1.5), u8(0x3E, 0x00));
        assert.deepEqual(Codec.float32.encode(1.5), u8(0x3F, 0xC0, 0x00, 0x00));
        assert.deepEqual(Codec.float64.encode(1), u8(0x3F, 0xF0, 0, 0, 0, 0, 0, 0));
    });

    await it('float64 round trips a range of values exactly', () => {
        for (const v of [0, 1, -1, 1.5, -1.5, Math.PI, Number.MAX_VALUE, Number.MIN_VALUE, Number.MAX_SAFE_INTEGER, Infinity, -Infinity])
            assert.equal(roundtrip(Codec.float64, v), v);
    });

    await it('float64 preserves NaN and -0', () => {
        assert.ok(Number.isNaN(roundtrip(Codec.float64, NaN)));
        assert.ok(Object.is(roundtrip(Codec.float64, -0), -0));
    });

    await it('float32 rounds to single precision', () => {
        assert.equal(roundtrip(Codec.float32, 1.5), 1.5);
        assert.equal(roundtrip(Codec.float32, Math.PI), Math.fround(Math.PI));
    });

    await it('float16 round trips representable values', () => {
        assert.equal(roundtrip(Codec.float16, 1.5), 1.5);
        assert.equal(roundtrip(Codec.float16, 65504), 65504);
        assert.equal(roundtrip(Codec.float16, Infinity), Infinity);
    });

    await it('reject non-numbers', () => {
        assert.throws(() => Codec.float64.encode(bad('1')), mismatchError);
        assert.throws(() => Codec.float32.encode(bad(1n)), mismatchError);
        assert.throws(() => Codec.float16.encode(bad(null)), mismatchError);
    });

    await it('Codec.number is the float64 codec', () => {
        assert.equal(Codec.number, Codec.float64);
    });
});

await describe('Codec.size', async () => {
    await it('encodes values below 32 in a single byte', () => {
        assert.deepEqual(Codec.size.encode(0), u8(0));
        assert.deepEqual(Codec.size.encode(5), u8(5));
        assert.deepEqual(Codec.size.encode(31), u8(31));
    });

    await it('stores the extra byte count in the top 3 bits of the first byte', () => {
        assert.deepEqual(Codec.size.encode(32), u8(0x20, 0x01));
        assert.deepEqual(Codec.size.encode(100), u8(0x24, 0x03));
    });

    await it('uses the minimal width at every boundary and round trips', () => {
        const boundaries: Array<[value: number, width: number]> = [
            [0, 1], [31, 1],
            [32, 2], [2 ** 13 - 1, 2],
            [2 ** 13, 3], [2 ** 21 - 1, 3],
            [2 ** 21, 4], [2 ** 29 - 1, 4],
            [2 ** 29, 5], [2 ** 32 - 1, 5], [2 ** 32, 5], [2 ** 37 - 1, 5],
            [2 ** 37, 6], [2 ** 45 - 1, 6],
            [2 ** 45, 7], [Number.MAX_SAFE_INTEGER, 7],
            [2 ** 53, 8], [2 ** 60, 8]
        ];
        for (const [value, width] of boundaries) {
            const encoded = Codec.size.encode(value);
            assert.equal(encoded.length, width, `width of ${value}`);
            assert.equal(Codec.size.decode(encoded), value, `round trip of ${value}`);
        }
    });

    await it('round trips pseudo-random safe integers', () => {
        const rand = createRandom(0xC0DEC);
        for (let i = 0; i < 2000; i++) {
            const value = Math.floor(rand() * 2 ** Math.floor(rand() * 53));
            assert.equal(roundtrip(Codec.size, value), value, `value ${value}`);
        }
    });

    await it('rejects negative, fractional, too-large and non-numeric values', () => {
        assert.throws(() => Codec.size.encode(-1), mismatchError);
        assert.throws(() => Codec.size.encode(1.5), mismatchError);
        assert.throws(() => Codec.size.encode(NaN), mismatchError);
        assert.throws(() => Codec.size.encode(Infinity), mismatchError);
        assert.throws(() => Codec.size.encode(2 ** 61), mismatchError);
        assert.throws(() => Codec.size.encode(bad('1')), mismatchError);
        assert.throws(() => Codec.size.encode(bad(1n)), mismatchError);
    });

    await it('throws when a multi-byte value is truncated', () => {
        assert.throws(() => Codec.size.decode(u8(0x20)), RangeError);
    });
});

await describe('Codec.bigint', async () => {
    await it('encodes zero as a single zero byte', () => {
        assert.deepEqual(Codec.bigint.encode(0n), u8(0));
    });

    await it('encodes a header of (byteCount << 1 | sign) followed by big-endian magnitude', () => {
        assert.deepEqual(Codec.bigint.encode(1n), u8(2, 1));
        assert.deepEqual(Codec.bigint.encode(-1n), u8(3, 1));
        assert.deepEqual(Codec.bigint.encode(255n), u8(2, 255));
        assert.deepEqual(Codec.bigint.encode(256n), u8(4, 1, 0));
        assert.deepEqual(Codec.bigint.encode(-256n), u8(5, 1, 0));
        assert.deepEqual(Codec.bigint.encode(0x010203n), u8(6, 1, 2, 3));
    });

    await it('round trips values of every byte length from 1 to 32', () => {
        for (let bytes = 1; bytes <= 32; bytes++) {
            const high = 1n << BigInt(bytes * 8 - 1);
            const allOnes = (1n << BigInt(bytes * 8)) - 1n;
            for (const value of [high, allOnes, high | 1n, -high, -allOnes]) {
                assert.equal(roundtrip(Codec.bigint, value), value, `${bytes} bytes: ${value}`);
            }
        }
    });

    await it('round trips around 64 bit boundaries', () => {
        for (const value of [2n ** 63n, 2n ** 63n - 1n, 2n ** 64n, 2n ** 64n - 1n, -(2n ** 64n), 2n ** 128n + 12345n, 2n ** 1000n])
            assert.equal(roundtrip(Codec.bigint, value), value);
    });

    await it('round trips pseudo-random values', () => {
        const rand = createRandom(0xB16);
        for (let i = 0; i < 500; i++) {
            const value = randomBigInt(rand, 40);
            assert.equal(roundtrip(Codec.bigint, value), value, `value ${value}`);
        }
    });

    await it('rejects non-bigint values', () => {
        assert.throws(() => Codec.bigint.encode(bad(1)), mismatchError);
        assert.throws(() => Codec.bigint.encode(bad('1')), mismatchError);
    });
});

await describe('Codec.string', async () => {
    await it('encodes a size prefix followed by utf-8 bytes', () => {
        assert.deepEqual(Codec.string.encode('abc'), u8(3, 0x61, 0x62, 0x63));
    });

    await it('encodes the empty string as a single zero byte', () => {
        assert.deepEqual(Codec.string.encode(''), u8(0));
        assert.equal(roundtrip(Codec.string, ''), '');
    });

    await it('prefixes with the byte length, not the character count', () => {
        assert.deepEqual(Codec.string.encode('é'), u8(2, 0xC3, 0xA9));
        assert.deepEqual(Codec.string.encode('😀'), u8(4, 0xF0, 0x9F, 0x98, 0x80));
    });

    await it('round trips unicode text', () => {
        for (const value of ['hello', 'héllo wörld', '日本語', '😀🎉', 'a\u0000b', 'line\nbreak'])
            assert.equal(roundtrip(Codec.string, value), value);
    });

    await it('uses a multi-byte size prefix for long strings', () => {
        const value = 'x'.repeat(100);
        const encoded = Codec.string.encode(value);
        assert.deepEqual([...encoded.subarray(0, 2)], [0x24, 0x03]);
        assert.equal(encoded.length, 102);
        assert.equal(Codec.string.decode(encoded), value);
        assert.equal(roundtrip(Codec.string, 'y'.repeat(100_000)).length, 100_000);
    });

    await it('rejects non-strings', () => {
        assert.throws(() => Codec.string.encode(bad(1)), mismatchError);
        assert.throws(() => Codec.string.encode(bad(null)), mismatchError);
    });

    await it('encodes lone surrogates as the replacement character', () => {
        assert.deepEqual(Codec.string.encode('\uD800'), u8(3, 0xEF, 0xBF, 0xBD));
        assert.equal(roundtrip(Codec.string, '\uD800'), '\uFFFD');
    });
});

await describe('Codec.bytes', async () => {
    await it('encodes a size prefix followed by the raw bytes', () => {
        assert.deepEqual(Codec.bytes.encode(u8(1, 2, 3)), u8(3, 1, 2, 3));
        assert.deepEqual(Codec.bytes.encode(u8()), u8(0));
    });

    await it('accepts Buffers (which are Uint8Arrays)', () => {
        assert.deepEqual(Codec.bytes.encode(Buffer.from([7, 8])), u8(2, 7, 8));
    });

    await it('round trips', () => {
        assert.deepEqual(roundtrip(Codec.bytes, u8(0, 255, 128)), u8(0, 255, 128));
        const large = new Uint8Array(1000).map((_, i) => i % 256);
        assert.deepEqual(roundtrip(Codec.bytes, large), large);
    });

    await it('decodes into a copy that does not alias the source buffer', () => {
        const source = u8(2, 7, 8);
        const result = Codec.bytes.decode(source);
        result[0] = 99;
        assert.equal(source[1], 7);
    });

    await it('rejects non Uint8Arrays', () => {
        assert.throws(() => Codec.bytes.encode(bad([1, 2])), mismatchError);
        assert.throws(() => Codec.bytes.encode(bad(new Uint16Array(1))), mismatchError);
    });

    await it('encodes only the window of a sub-array', () => {
        assert.deepEqual(Codec.bytes.encode(u8(0, 1, 2, 3).subarray(1, 3)), u8(2, 1, 2));
        assert.deepEqual(Codec.bytesView.encode(u8(0, 1, 2, 3).subarray(1, 3)), u8(2, 1, 2));
    });
});

await describe('Codec.bytesView', async () => {
    await it('uses the same wire format as Codec.bytes', () => {
        assert.deepEqual(Codec.bytesView.encode(u8(1, 2, 3)), Codec.bytes.encode(u8(1, 2, 3)));
    });

    await it('decodes into a view that aliases the source buffer', () => {
        const source = u8(2, 7, 8);
        const result = Codec.bytesView.decode(source);
        assert.deepEqual(result, u8(7, 8));
        result[0] = 99;
        assert.equal(source[1], 99);
    });

    await it('rejects non Uint8Arrays', () => {
        assert.throws(() => Codec.bytesView.encode(bad('abc')), mismatchError);
    });
});

await describe('Codec.bufferView', async () => {
    await it('encodes the raw bytes of any ArrayBufferView', () => {
        const view = new Uint16Array([1, 2]);
        const expected = new Uint8Array(view.buffer);
        const encoded = Codec.bufferView.encode(view);
        assert.equal(encoded[0], 4);
        assert.deepEqual(encoded.subarray(1), expected);
    });

    await it('respects byteOffset and byteLength of the view', () => {
        const backing = u8(0, 1, 2, 3, 4, 5);
        assert.deepEqual(Codec.bufferView.encode(backing.subarray(2, 5)), u8(3, 2, 3, 4));
    });

    await it('supports DataViews', () => {
        assert.deepEqual(Codec.bufferView.encode(new DataView(new ArrayBuffer(3))), u8(3, 0, 0, 0));
    });

    await it('decodes into a Uint8Array', () => {
        const result = Codec.bufferView.decode(u8(2, 9, 8));
        assert.ok(result instanceof Uint8Array);
        assert.deepEqual(result, u8(9, 8));
    });

    await it('rejects values that are not ArrayBuffer views', () => {
        assert.throws(() => Codec.bufferView.encode(bad(new ArrayBuffer(1))), mismatchError);
        assert.throws(() => Codec.bufferView.encode(bad([1])), mismatchError);
    });
});

await describe('Codec.date', async () => {
    await it('encodes as an ISO string', () => {
        const encoded = Codec.date.encode(new Date(0));
        assert.equal(encoded[0], 24);
        assert.equal(Codec.string.decode(encoded), '1970-01-01T00:00:00.000Z');
    });

    await it('round trips with millisecond precision', () => {
        for (const date of [new Date(0), new Date('2024-05-06T07:08:09.123Z'), new Date('1900-01-01T00:00:00.000Z')])
            assert.equal(roundtrip(Codec.date, date).getTime(), date.getTime());
    });

    await it('rejects invalid dates and non-dates', () => {
        assert.throws(() => Codec.date.encode(new Date('nope')), mismatchError);
        assert.throws(() => Codec.date.encode(bad('2024-01-01')), mismatchError);
        assert.throws(() => Codec.date.encode(bad(0)), mismatchError);
    });
});

await describe('Codec.temporal', async () => {
    const cases: Array<[name: string, codec: Codec<unknown>, value: { toString(): string; }]> = [
        ['instant', Codec.temporal.instant, Temporal.Instant.from('2024-01-02T03:04:05.123456789Z')],
        ['instant (before epoch)', Codec.temporal.instant, Temporal.Instant.from('1900-01-01T00:00:00Z')],
        ['zonedDateTime', Codec.temporal.zonedDateTime, Temporal.ZonedDateTime.from('2024-01-02T03:04:05+01:00[Europe/Paris]')],
        ['plainDateTime', Codec.temporal.plainDateTime, Temporal.PlainDateTime.from('2024-01-02T03:04:05.678')],
        ['plainDate', Codec.temporal.plainDate, Temporal.PlainDate.from('2024-02-29')],
        ['plainTime', Codec.temporal.plainTime, Temporal.PlainTime.from('03:04:05.678')],
        ['plainYearMonth', Codec.temporal.plainYearMonth, Temporal.PlainYearMonth.from('2024-02')],
        ['plainMonthDay', Codec.temporal.plainMonthDay, Temporal.PlainMonthDay.from('02-29')],
        ['duration', Codec.temporal.duration, Temporal.Duration.from('P1Y2M3DT4H5M6S')]
    ];

    for (const [name, codec, value] of cases) {
        await it(`${name} round trips`, () => {
            const result = roundtrip(codec, value);
            assert.ok(result instanceof (value.constructor as new () => unknown));
            assert.equal(result?.toString(), value.toString());
        });
    }

    await it('instant is encoded as a bigint of epoch nanoseconds', () => {
        assert.deepEqual(Codec.temporal.instant.encode(Temporal.Instant.fromEpochNanoseconds(0n)), u8(0));
        assert.deepEqual(Codec.temporal.instant.encode(Temporal.Instant.fromEpochNanoseconds(1n)), u8(2, 1));
    });

    await it('rejects values of the wrong temporal type', () => {
        assert.throws(() => Codec.temporal.plainDate.encode(bad(Temporal.PlainTime.from('01:00'))), mismatchError);
        assert.throws(() => Codec.temporal.instant.encode(bad('2024-01-01T00:00:00Z')), mismatchError);
        assert.throws(() => Codec.temporal.duration.encode(bad('P1D')), mismatchError);
    });
});

await describe('Codec.knownSymbol', async () => {
    await it('round trips registered symbols', () => {
        const sym = Symbol.for('codec.test.symbol');
        assert.equal(roundtrip(Codec.knownSymbol, sym), sym);
    });

    await it('encodes registered symbols by their key', () => {
        assert.deepEqual(Codec.knownSymbol.encode(Symbol.for('a')), u8(0, 1, 0x61));
    });

    await it('round trips well-known symbols', () => {
        for (const sym of [Symbol.iterator, Symbol.asyncIterator, Symbol.hasInstance, Symbol.toPrimitive, Symbol.toStringTag])
            assert.equal(roundtrip(Codec.knownSymbol, sym), sym);
    });

    await it('encodes well-known symbols by their name', () => {
        const encoded = Codec.knownSymbol.encode(Symbol.iterator);
        assert.equal(encoded[0], 1);
        assert.equal(Codec.string.decode(encoded.subarray(1)), 'iterator');
    });

    await it('distinguishes registered symbols from well-known symbols with the same name', () => {
        const registered = Symbol.for('iterator');
        assert.notEqual(registered, Symbol.iterator);
        assert.notDeepEqual(Codec.knownSymbol.encode(registered), Codec.knownSymbol.encode(Symbol.iterator));
        assert.equal(roundtrip(Codec.knownSymbol, registered), registered);
        assert.equal(roundtrip(Codec.knownSymbol, Symbol.iterator), Symbol.iterator);
        for (const name of ['asyncIterator', 'hasInstance', 'toPrimitive', 'toStringTag']) {
            const wellKnown = Symbol[name as 'iterator'];
            assert.equal(roundtrip(Codec.knownSymbol, Symbol.for(name)), Symbol.for(name));
            assert.equal(roundtrip(Codec.knownSymbol, wellKnown), wellKnown);
        }
    });

    await it('picks up changes to the members of Symbol', () => {
        const added = Symbol('added');
        const key = 'codecTestAdded';
        assert.throws(() => Codec.knownSymbol.encode(added), mismatchError);
        Object.defineProperty(Symbol, key, { value: added, configurable: true });
        try {
            assert.equal(roundtrip(Codec.knownSymbol, added), added);
        } finally {
            Reflect.deleteProperty(Symbol, key);
        }
        assert.throws(() => Codec.knownSymbol.encode(added), mismatchError);
    });

    await it('distinguishes them inside Codec.unknown', () => {
        const codec = Codec.unknown();
        assert.equal(roundtrip(codec, Symbol.for('iterator')), Symbol.for('iterator'));
        assert.equal(roundtrip(codec, Symbol.iterator), Symbol.iterator);
    });

    await it('rejects unknown well-known symbol names on decode', () => {
        const bytes = Uint8Array.from([1, ...Codec.string.encode('notASymbol')]);
        assert.throws(() => Codec.knownSymbol.decode(bytes), /Unknown well known symbol/);
    });

    await it('rejects unregistered local symbols', () => {
        assert.throws(() => Codec.knownSymbol.encode(Symbol('local')), mismatchError);
    });

    await it('rejects non-symbols', () => {
        assert.throws(() => Codec.knownSymbol.encode(bad('iterator')), mismatchError);
    });

    await it('rejects well known names that are not symbols on Symbol', () => {
        for (const name of ['prototype', 'length', 'name', 'for', 'keyFor', 'toString', 'constructor', '__proto__']) {
            const bytes = Uint8Array.from([1, ...Codec.string.encode(name)]);
            assert.throws(() => Codec.knownSymbol.decode(bytes), /Unknown well known symbol/, name);
        }
    });
});

await describe('Codec.json', async () => {
    await it('encodes the JSON text as a string', () => {
        assert.deepEqual(Codec.json.encode(1), u8(1, 0x31));
        assert.equal(Codec.string.decode(Codec.json.encode({ a: [1, 2] })), '{"a":[1,2]}');
    });

    await it('round trips JSON compatible values', () => {
        for (const value of [null, true, 1.5, 'text', [1, 'a', null], { a: { b: [1, 2, 3] } }, {}, []])
            assert.deepEqual(roundtrip(Codec.json, value), value);
    });

    await it('rejects values that cannot be serialised', () => {
        const circular: Record<string, unknown> = {};
        circular.self = circular;
        assert.throws(() => Codec.json.encode(circular), mismatchError);
        assert.throws(() => Codec.json.encode(1n), mismatchError);
    });

    await it('rejects values that JSON.stringify turns into undefined', () => {
        assert.throws(() => Codec.json.encode(undefined), mismatchError);
        assert.throws(() => Codec.json.encode(() => 1), mismatchError);
        assert.throws(() => Codec.json.encode(Symbol('x')), mismatchError);
    });

    await it('only serialises a value once per encode', () => {
        let calls = 0;
        const value = {
            toJSON: () => {
                calls++;
                return { ok: true };
            }
        };
        const encoded = Codec.json.encode(value);
        assert.equal(calls, 1);
        assert.deepEqual(Codec.json.decode(encoded), { ok: true });
    });

    await it('throws a SyntaxError when decoding invalid JSON text', () => {
        assert.throws(() => Codec.json.decode(Codec.string.encode('{nope')), SyntaxError);
    });
});

await describe('Codec.transform', async () => {
    const numericString = Codec.number.transform<string>({
        test: v => typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v)),
        encode: v => Number(v),
        decode: v => String(v)
    });

    await it('encodes via the inner codec and decodes back', () => {
        assert.deepEqual(numericString.encode('1.5'), Codec.float64.encode(1.5));
        assert.equal(roundtrip(numericString, '42'), '42');
    });

    await it('rejects values failing the test callback', () => {
        assert.throws(() => numericString.encode('abc'), mismatchError);
        assert.throws(() => numericString.encode(bad(5)), mismatchError);
    });

    await it('rejects values whose transformed form does not match the inner codec', () => {
        const codec = Codec.uint8.transform<string>({
            test: v => typeof v === 'string',
            encode: v => v.length,
            decode: v => 'x'.repeat(v)
        });
        assert.equal(roundtrip(codec, 'abc'), 'xxx');
        assert.throws(() => codec.encode('x'.repeat(300)), mismatchError);
    });

    await it('calls encode only once per value during Codec.encode', () => {
        let calls = 0;
        const codec = Codec.number.transform<string>({
            test: v => typeof v === 'string',
            encode: v => {
                calls++;
                return Number(v);
            },
            decode: v => String(v)
        });
        codec.encode('5');
        assert.equal(calls, 1);
    });

    await it('the static and instance forms are equivalent', () => {
        const options = { test: (v: unknown) => typeof v === 'number', encode: (v: number) => v, decode: (v: number) => v };
        assert.deepEqual(
            Codec.transform(Codec.uint8, options).encode(5),
            Codec.uint8.transform(options).encode(5)
        );
    });

    await it('can be chained', () => {
        const chained = numericString.transform<{ n: string; }>({
            test: v => typeof v === 'object' && v !== null && typeof (v as { n: unknown; }).n === 'string',
            encode: v => v.n,
            decode: v => ({ n: v })
        });
        assert.deepEqual(roundtrip(chained, { n: '7' }), { n: '7' });
        assert.throws(() => chained.encode({ n: 'seven' }), mismatchError);
    });
});

await describe('Codec.stringify', async () => {
    await it('uses the constructor to revive when no reviver is given', () => {
        const codec = Codec.stringify(URL);
        const url = new URL('https://example.com/a?b=1');
        const result = roundtrip(codec, url);
        assert.ok(result instanceof URL);
        assert.equal(result.href, url.href);
    });

    await it('uses the reviver when given', () => {
        const codec = Codec.stringify(URL, v => new URL(v.toUpperCase()));
        const result = codec.decode(Codec.string.encode('https://example.com/'));
        assert.equal(result.hostname, 'example.com');
        assert.equal(result.protocol, 'https:');
    });

    await it('encodes via toString()', () => {
        const url = new URL('https://example.com/');
        assert.deepEqual(Codec.stringify(URL).encode(url), Codec.string.encode(url.toString()));
    });

    await it('rejects values that are not instances of the type', () => {
        assert.throws(() => Codec.stringify(URL).encode(bad('https://example.com/')), mismatchError);
    });
});

await describe('Codec.lazy', async () => {
    await it('does not call the getter until first use', () => {
        let calls = 0;
        const codec = Codec.lazy(() => {
            calls++;
            return Codec.uint8;
        });
        assert.equal(calls, 0);
        codec.encode(1);
        assert.equal(calls, 1);
    });

    await it('calls the getter only once', () => {
        let calls = 0;
        const codec = Codec.lazy(() => {
            calls++;
            return Codec.uint8;
        });
        roundtrip(codec, 1);
        roundtrip(codec, 2);
        assert.equal(calls, 1);
    });

    await it('behaves like the wrapped codec', () => {
        const codec = Codec.lazy(() => Codec.string);
        assert.deepEqual(codec.encode('a'), Codec.string.encode('a'));
        assert.equal(roundtrip(codec, 'hello'), 'hello');
        assert.throws(() => codec.encode(bad(1)), mismatchError);
    });

    await it('supports recursive structures', () => {
        interface Tree { value: number; children: Tree[]; }
        const tree: Codec<Tree> = Codec.strictObject({
            value: Codec.uint8,
            children: Codec.array(Codec.lazy(() => tree))
        });
        const value: Tree = {
            value: 1,
            children: [
                { value: 2, children: [] },
                { value: 3, children: [{ value: 4, children: [] }] }
            ]
        };
        assert.deepEqual(tree.encode({ value: 1, children: [{ value: 2, children: [] }] }), u8(0, 1, 0, 1, 0, 2, 0, 0));
        assert.deepEqual(roundtrip(tree, value), value);
    });
});

await describe('Codec.union', async () => {
    const stringOrByte = Codec.union([Codec.string, Codec.uint8]);

    await it('prefixes the 1-based member index', () => {
        assert.deepEqual(stringOrByte.encode('a'), u8(0, 1, 0x61));
        assert.deepEqual(stringOrByte.encode(5), u8(1, 5));
    });

    await it('round trips each member', () => {
        assert.equal(roundtrip(stringOrByte, 'hello'), 'hello');
        assert.equal(roundtrip(stringOrByte, 200), 200);
    });

    await it('rejects values matching no member', () => {
        assert.throws(() => stringOrByte.encode(bad(true)), mismatchError);
        assert.throws(() => stringOrByte.encode(bad(256)), mismatchError);
    });

    await it('picks the first matching member', () => {
        const encoded = Codec.union([Codec.float64, Codec.uint8]).encode(5);
        assert.equal(encoded[0], 0);
        assert.equal(encoded.length, 9);
    });

    await it('throws on unknown discriminators', () => {
        assert.throws(() => stringOrByte.decode(u8(8)), /Unknown union discriminator: 8/);
        assert.throws(() => stringOrByte.decode(u8(10)), /Unknown union discriminator: 10/);
    });

    await it('flattens nested unions', () => {
        const nested = Codec.union([Codec.union([Codec.string, Codec.uint8]), Codec.boolean]);
        assert.deepEqual(nested.encode(true), u8(2, 1));
        assert.deepEqual(nested.encode('a'), u8(0, 1, 0x61));
        assert.equal(roundtrip(nested, true), true);
    });

    await it('de-duplicates identical members', () => {
        assert.deepEqual(Codec.union([Codec.string, Codec.string, Codec.uint8]).encode(5), u8(1, 5));
    });

    await it('supports multi-byte discriminators for large unions', () => {
        const values = Array.from({ length: 40 }, (_, i) => i);
        const codec = Codec.enum(values);
        assert.deepEqual(codec.encode(36), u8(0x24, 0x01));
        for (const v of values)
            assert.equal(roundtrip(codec, v), v);
    });

    await it('supports discriminated unions of objects', () => {
        const codec = Codec.union([
            Codec.strictObject({ type: Codec.literal('a'), x: Codec.uint8 }),
            Codec.strictObject({ type: Codec.literal('b'), y: Codec.string })
        ]);
        assert.deepEqual(codec.encode({ type: 'b', y: 'hi' }), u8(1, 0, 2, 0x68, 0x69));
        assert.deepEqual(roundtrip(codec, { type: 'a', x: 7 }), { type: 'a', x: 7 });
        assert.deepEqual(roundtrip(codec, { type: 'b', y: 'hi' }), { type: 'b', y: 'hi' });
        assert.throws(() => codec.encode(bad({ type: 'c' })), mismatchError);
    });

    await it('measure and write throw for values that match no member', () => {
        const { measure, write } = Codec.union([Codec.string, Codec.uint8]).encoder;
        const ctx = new CodecContext();
        assert.throws(() => measure(bad(true), ctx), /Unknown union entry: true/);
        assert.throws(() => write(bad(true), new ByteCursor(new Uint8Array(4)), ctx), /Unknown union entry: true/);
    });

    await it('an empty union rejects everything', () => {
        const empty = Codec.union([]);
        assert.throws(() => empty.encode(bad(1)), mismatchError);
        assert.throws(() => empty.decode(u8(0)), /Unknown union discriminator: 0/);
    });

    await it('only tests each member once per encode', () => {
        let calls = 0;
        const counted = Codec.string.refine(() => {
            calls++;
            return true;
        });
        Codec.union([counted, Codec.uint8]).encode('x');
        assert.equal(calls, 1);
    });
});

await describe('Codec.enum', async () => {
    const codec = Codec.enum(['a', 'b', 'c'] as const);

    await it('encodes members as a zero-payload discriminator', () => {
        assert.deepEqual(codec.encode('a'), u8(0));
        assert.deepEqual(codec.encode('c'), u8(2));
    });

    await it('round trips every member', () => {
        for (const v of ['a', 'b', 'c'] as const)
            assert.equal(roundtrip(codec, v), v);
    });

    await it('rejects other values', () => {
        assert.throws(() => codec.encode(bad('d')), mismatchError);
    });

    await it('supports mixed value types', () => {
        const mixed = Codec.enum([1, 'one', null, true] as const);
        for (const v of [1, 'one', null, true] as const)
            assert.equal(roundtrip(mixed, v), v);
    });
});

await describe('nullable', async () => {
    await it('static and instance forms encode null and values', () => {
        for (const codec of [Codec.nullable(Codec.string), Codec.string.nullable()]) {
            assert.deepEqual(codec.encode('a'), u8(0, 1, 0x61));
            assert.deepEqual(codec.encode(null), u8(1));
            assert.equal(roundtrip(codec, null), null);
            assert.equal(roundtrip(codec, 'a'), 'a');
            assert.throws(() => codec.encode(bad(undefined)), mismatchError);
        }
    });
});

await describe('optional', async () => {
    await it('static and instance forms encode undefined and values', () => {
        for (const codec of [Codec.optional(Codec.uint8), Codec.uint8.optional()]) {
            assert.deepEqual(codec.encode(5), u8(0, 5));
            assert.deepEqual(codec.encode(undefined), u8(1));
            assert.equal(roundtrip(codec, undefined), undefined);
            assert.equal(roundtrip(codec, 5), 5);
            assert.throws(() => codec.encode(bad(null)), mismatchError);
        }
    });

    await it('isOptional identifies optional codecs only', () => {
        assert.ok(Codec.isOptional(Codec.uint8.optional()));
        assert.ok(!Codec.isOptional(Codec.uint8));
        assert.ok(!Codec.isOptional(Codec.uint8.nullable()));
    });

    await it('optional of an optional returns the same codec', () => {
        const optional = Codec.uint8.optional();
        assert.equal(Codec.optional(optional), optional);
    });
});

await describe('Codec.array', async () => {
    await it('encodes a size prefix followed by each element', () => {
        assert.deepEqual(Codec.array(Codec.uint8).encode([1, 2, 3]), u8(0, 3, 1, 2, 3));
        assert.deepEqual(Codec.array(Codec.uint8).encode([]), u8(0, 0));
    });

    await it('round trips', () => {
        assert.deepEqual(roundtrip(Codec.array(Codec.string), ['a', 'bc', '']), ['a', 'bc', '']);
        const big = Array.from({ length: 1000 }, (_, i) => i % 256);
        assert.deepEqual(roundtrip(Codec.array(Codec.uint8), big), big);
    });

    await it('rejects non-arrays and arrays with bad elements', () => {
        assert.throws(() => Codec.array(Codec.uint8).encode(bad('abc')), mismatchError);
        assert.throws(() => Codec.array(Codec.uint8).encode(bad(new Set([1]))), mismatchError);
        assert.throws(() => Codec.array(Codec.uint8).encode(bad([1, 'x'])), mismatchError);
    });

    await it('supports nesting and the instance / readonly helpers', () => {
        const nested = Codec.uint8.array().array();
        assert.deepEqual(roundtrip(nested, [[1], [], [2, 3]]), [[1], [], [2, 3]]);
        assert.deepEqual(roundtrip(Codec.readonlyArray(Codec.uint8), [1, 2]), [1, 2]);
        assert.deepEqual(roundtrip(Codec.uint8.readonlyArray(), [1, 2]), [1, 2]);
    });
});

await describe('Codec.set', async () => {
    await it('encodes a size prefix followed by each element in insertion order', () => {
        assert.deepEqual(Codec.set(Codec.uint8).encode(new Set([3, 1, 2])), u8(0, 3, 3, 1, 2));
        assert.deepEqual(Codec.set(Codec.uint8).encode(new Set()), u8(0, 0));
    });

    await it('round trips and preserves order', () => {
        const result = roundtrip(Codec.set(Codec.string), new Set(['b', 'a', 'c']));
        assert.ok(result instanceof Set);
        assert.deepEqual([...result], ['b', 'a', 'c']);
    });

    await it('rejects non-sets and sets with bad elements', () => {
        assert.throws(() => Codec.set(Codec.uint8).encode(bad([1])), mismatchError);
        assert.throws(() => Codec.set(Codec.uint8).encode(bad(new Set(['x']))), mismatchError);
    });

    await it('supports the instance / readonly helpers', () => {
        assert.deepEqual(roundtrip(Codec.uint8.set(), new Set([1, 2])), new Set([1, 2]));
        assert.deepEqual(roundtrip(Codec.readonlySet(Codec.uint8), new Set([1])), new Set([1]));
        assert.deepEqual(roundtrip(Codec.uint8.readonlySet(), new Set([1])), new Set([1]));
    });
});

await describe('Codec.map', async () => {
    const codec = Codec.map(Codec.string, Codec.uint8);

    await it('encodes a size prefix followed by key/value pairs', () => {
        assert.deepEqual(codec.encode(new Map([['a', 1], ['b', 2]])), u8(0, 2, 1, 0x61, 1, 1, 0x62, 2));
        assert.deepEqual(codec.encode(new Map()), u8(0, 0));
    });

    await it('round trips and preserves order', () => {
        const input = new Map([['z', 1], ['a', 2]]);
        const result = roundtrip(codec, input);
        assert.ok(result instanceof Map);
        assert.deepEqual([...result], [['z', 1], ['a', 2]]);
    });

    await it('supports non-string keys', () => {
        const numeric = Codec.map(Codec.uint8, Codec.string);
        assert.deepEqual(roundtrip(numeric, new Map([[1, 'a'], [2, 'b']])), new Map([[1, 'a'], [2, 'b']]));
    });

    await it('rejects non-maps and maps with bad keys or values', () => {
        assert.throws(() => codec.encode(bad({ a: 1 })), mismatchError);
        assert.throws(() => codec.encode(bad(new Map([[1, 1]]))), mismatchError);
        assert.throws(() => codec.encode(bad(new Map([['a', 'x']]))), mismatchError);
    });

    await it('readonlyMap behaves the same', () => {
        const readonly = Codec.readonlyMap(Codec.string, Codec.uint8);
        assert.deepEqual(roundtrip(readonly, new Map([['a', 1]])), new Map([['a', 1]]));
    });
});

await describe('Codec.tuple', async () => {
    const codec = Codec.tuple([Codec.uint8, Codec.string]);

    await it('encodes elements back to back with no length prefix', () => {
        assert.deepEqual(codec.encode([1, 'x']), u8(0, 1, 1, 0x78));
    });

    await it('round trips', () => {
        assert.deepEqual(roundtrip(codec, [7, 'hello']), [7, 'hello']);
    });

    await it('supports the empty tuple', () => {
        const empty = Codec.tuple([]);
        assert.deepEqual(empty.encode([]), u8(0));
        assert.deepEqual(empty.decode(u8(0)), []);
    });

    await it('rejects wrong lengths, wrong element types and non-arrays', () => {
        assert.throws(() => codec.encode(bad([1])), mismatchError);
        assert.throws(() => codec.encode(bad([1, 'x', 2])), mismatchError);
        assert.throws(() => codec.encode(bad(['x', 1])), mismatchError);
        assert.throws(() => codec.encode(bad('ab')), mismatchError);
    });
});

await describe('Codec.record', async () => {
    const codec = Codec.record(Codec.string, Codec.uint8);

    await it('encodes a size prefix followed by key/value pairs', () => {
        assert.deepEqual(codec.encode({ a: 1, b: 2 }), u8(0, 2, 1, 0x61, 1, 1, 0x62, 2));
        assert.deepEqual(codec.encode({}), u8(0, 0));
    });

    await it('round trips', () => {
        assert.deepEqual(roundtrip(codec, { x: 1, y: 2, z: 3 }), { x: 1, y: 2, z: 3 });
    });

    await it('supports symbol keys when the key codec allows them', () => {
        const sym = Symbol.for('codec.test.record');
        const withSymbols = Codec.record(Codec.union([Codec.string, Codec.knownSymbol]), Codec.uint8);
        assert.deepEqual(roundtrip(withSymbols, { a: 1, [sym]: 2 }), { a: 1, [sym]: 2 });
    });

    await it('rejects null', () => {
        assert.throws(() => codec.encode(bad(null)), mismatchError);
    });

    await it('accepts any object, encoding its own properties as a plain object', () => {
        const nullProto = Object.assign(Object.create(null) as Record<string, number>, { a: 1 });
        assert.deepEqual(roundtrip(codec, nullProto), { a: 1 });
        class Foo { public a = 1; }
        assert.deepEqual(roundtrip(codec, new Foo() as unknown as Record<string, number>), { a: 1 });
        assert.deepEqual(roundtrip(codec, new Map() as unknown as Record<string, number>), {});
    });

    await it('rejects bad keys and bad values', () => {
        assert.throws(() => codec.encode(bad({ a: 'x' })), mismatchError);
        assert.throws(() => codec.encode(bad({ [Symbol.for('k')]: 1 })), mismatchError);
    });

    await it('does not allow a "__proto__" key to pollute the prototype on decode', () => {
        const hostile = JSON.parse('{"__proto__": 1}') as Record<string, number>;
        const result = roundtrip(codec, hostile);
        assert.equal(Object.getPrototypeOf(result), Object.prototype);
        assert.ok(Object.hasOwn(result, '__proto__'));
        assert.equal(Object.getOwnPropertyDescriptor(result, '__proto__')?.value, 1);
    });

    await it('ignores non-enumerable properties', () => {
        const value = { a: 1 };
        Object.defineProperty(value, 'hidden', { value: 2, enumerable: false });
        assert.deepEqual(codec.encode(value), codec.encode({ a: 1 }));
        assert.deepEqual(roundtrip(codec, value), { a: 1 });
    });

    await it('accepts functions, encoding their own enumerable properties', () => {
        const fn = bad<Record<string, number>>(Object.assign(() => 1, { a: 1 }));
        assert.deepEqual(roundtrip(codec, fn), { a: 1 });
    });

    await it('rejects primitives', () => {
        assert.throws(() => codec.encode(bad('str')), mismatchError);
        assert.throws(() => codec.encode(bad(1)), mismatchError);
        assert.throws(() => codec.encode(bad(undefined)), mismatchError);
    });
});

await describe('Codec.strictObject', async () => {
    const codec = Codec.strictObject({ a: Codec.uint8, b: Codec.string });
    const codecWithOptional = Codec.strictObject({ a: Codec.uint8, b: Codec.string.optional() });

    await it('encodes properties in shape order with no framing', () => {
        assert.deepEqual(codec.encode({ a: 1, b: 'x' }), u8(0, 1, 1, 0x78));
    });

    await it('is independent of the order properties are defined on the value', () => {
        assert.deepEqual(codec.encode({ b: 'x', a: 1 }), codec.encode({ a: 1, b: 'x' }));
    });

    await it('round trips', () => {
        assert.deepEqual(roundtrip(codec, { a: 9, b: 'hello' }), { a: 9, b: 'hello' });
    });

    await it('decodes to a plain object', () => {
        assert.equal(Object.getPrototypeOf(roundtrip(codec, { a: 1, b: '' })), Object.prototype);
    });

    await it('rejects extra properties (strict)', () => {
        assert.throws(() => codec.encode(bad({ a: 1, b: 'x', c: 2 })), mismatchError);
    });

    await it('rejects missing required properties', () => {
        assert.throws(() => codec.encode(bad({ a: 1 })), mismatchError);
    });

    await it('rejects wrongly typed properties', () => {
        assert.throws(() => codec.encode(bad({ a: 'x', b: 'x' })), mismatchError);
    });

    await it('rejects null, arrays and primitives', () => {
        assert.throws(() => codec.encode(bad(null)), mismatchError);
        assert.throws(() => codec.encode(bad([1, 'x'])), mismatchError);
        assert.throws(() => codec.encode(bad('str')), mismatchError);
    });

    await it('supports the empty object', () => {
        const empty = Codec.strictObject({});
        assert.deepEqual(empty.encode({}), u8(0));
        assert.deepEqual(empty.decode(u8(0)), {});
    });

    await it('supports symbol keys', () => {
        const sym = Symbol('key');
        const withSymbol = Codec.strictObject({ [sym]: Codec.uint8, name: Codec.string });
        assert.deepEqual(roundtrip(withSymbol, { [sym]: 4, name: 'n' }), { [sym]: 4, name: 'n' });
    });

    await it('requires keys whose codec accepts undefined to be present', () => {
        const strictUndefined = Codec.strictObject({ a: Codec.undefined });
        assert.deepEqual(roundtrip(strictUndefined, { a: undefined }), { a: undefined });
        assert.throws(() => strictUndefined.encode(bad({})), mismatchError);
    });

    await it('requires a plain object as the shape', () => {
        assert.throws(() => Codec.strictObject(bad<{ x: Codec<0>; }>(Object.create(null))), /plain objects/);
        assert.throws(() => Codec.strictObject(bad<{ x: Codec<0>; }>(new class Shape { }())), /plain objects/);
        assert.throws(() => Codec.object(bad<{ x: Codec<0>; }>(Object.create(null))), /plain objects/);
        assert.throws(() => Codec.object(bad<{ x: Codec<0>; }>(new class Shape { }())), /plain objects/);
    });

    await it('does not allow a "__proto__" key to pollute the prototype on decode', () => {
        const hostile = Codec.strictObject({ ['__proto__']: Codec.uint8 });
        const input = JSON.parse('{"__proto__": 5}') as never;
        const result = roundtrip(hostile, input) as Record<string, unknown>;
        assert.equal(Object.getPrototypeOf(result), Object.prototype);
        assert.equal(Object.getOwnPropertyDescriptor(result, '__proto__')?.value, 5);
    });

    await it('works for nested objects and collections', () => {
        const nested = Codec.strictObject({
            id: Codec.uint32,
            tags: Codec.array(Codec.string),
            meta: Codec.strictObject({ created: Codec.date, flags: Codec.set(Codec.string) }),
            lookup: Codec.map(Codec.string, Codec.array(Codec.int8))
        });
        const value = {
            id: 123456,
            tags: ['a', 'b'],
            meta: { created: new Date('2024-01-01T00:00:00.000Z'), flags: new Set(['x']) },
            lookup: new Map([['k', [-1, 0, 1]]])
        };
        assert.deepEqual(roundtrip(nested, value), value);
    });

    await it('ignores non-enumerable extra properties when strict', () => {
        const codec = Codec.strictObject({ a: Codec.uint8 });
        const value = { a: 1 };
        Object.defineProperty(value, 'hidden', { value: 2, enumerable: false });
        assert.deepEqual(codec.encode(value), codec.encode({ a: 1 }));
    });

    await it('write throws when a required property is missing', () => {
        const codec = Codec.strictObject({ a: Codec.uint8, b: Codec.string });
        const { write } = codec.encoder;
        assert.throws(
            () => write(bad({ a: 1 }), new ByteCursor(new Uint8Array(16)), new CodecContext()),
            /Value is missing property b/
        );
    });

    type AB = { a: number; b: string; };

    await it('encodes required properties that are inherited', () => {
        const codec = Codec.strictObject({ a: Codec.uint8, b: Codec.string });
        const value = bad<AB>(Object.assign(Object.create({ a: 1 }) as object, { b: 'x' }));
        assert.deepEqual(codec.encode(value), codec.encode({ a: 1, b: 'x' }));
        const result = roundtrip(codec, value);
        assert.deepEqual(result, { a: 1, b: 'x' });
        assert.equal(Object.getPrototypeOf(result), Object.prototype);
    });

    await it('encodes required properties that are non-enumerable', () => {
        const codec = Codec.strictObject({ a: Codec.uint8, b: Codec.string });
        const value = { b: 'x' };
        Object.defineProperty(value, 'a', { value: 1, enumerable: false });
        assert.deepEqual(codec.encode(bad<AB>(value)), codec.encode({ a: 1, b: 'x' }));
        assert.deepEqual(roundtrip(codec, bad<AB>(value)), { a: 1, b: 'x' });
    });

    await it('encodes optional properties that are inherited as present, not omitted', () => {
        const codec = Codec.strictObject({ a: Codec.uint8.optional() });
        const value = bad<{ a?: number; }>(Object.create({ a: 1 }));
        assert.deepEqual(codec.encode(value), codec.encode({ a: 1 }));
        assert.deepEqual(roundtrip(codec, value), { a: 1 });
    });

    await it('encodes accessor properties defined on a class prototype', () => {
        let x = 3;
        let y = 4;
        class Point {
            public get x(): number { return x; }
            public get y(): number { return y; }
        }
        const codec = Codec.strictObject({ x: Codec.uint8, y: Codec.uint8 });
        assert.deepEqual(roundtrip(codec, bad<{ x: number; y: number; }>(new Point())), { x: 3, y: 4 });
        x = 10;
        y = 11;
        assert.deepEqual(roundtrip(codec, bad<{ x: number; y: number; }>(new Point())), { x: 10, y: 11 });
    });

    await it('still treats missing properties as missing', () => {
        const codec = Codec.strictObject({ a: Codec.uint8, b: Codec.string.optional() });
        assert.throws(() => codec.encode(bad({})), mismatchError);
        assert.ok(!Object.hasOwn(roundtrip(codec, { a: 1 }), 'b'));
    });

    await it('measure and write agree on the size of the output for every property kind', () => {
        const codec = Codec.strictObject({ a: Codec.uint8, b: Codec.string.optional(), c: Codec.uint8.optional() });
        const proto = { b: 'inherited' };
        const value = bad<{ a: number; b?: string; c?: number; }>(Object.assign(Object.create(proto) as object, { a: 1 }));
        // encode() allocates exactly `measure` bytes, and decode() requires that they are all consumed.
        assert.deepEqual(roundtrip(codec, value), { a: 1, b: 'inherited' });
    });

    await it('encodes an omitted property as a marker', () => {
        assert.deepEqual(codecWithOptional.encode({ a: 1 }), u8(0, 1, 0));
    });

    await it('encodes a present property after the marker discriminator', () => {
        assert.deepEqual(codecWithOptional.encode({ a: 1, b: 'x' }), u8(0, 1, 1, 1, 0x78));
    });

    await it('distinguishes an omitted property from an explicit undefined', () => {
        assert.deepEqual(codecWithOptional.encode({ a: 1, b: undefined }), u8(0, 1, 2));

        const omitted = roundtrip(codecWithOptional, { a: 1 });
        assert.ok(!Object.hasOwn(omitted, 'b'));
        assert.deepEqual(omitted, { a: 1 });

        const explicit = roundtrip(codecWithOptional, { a: 1, b: undefined });
        assert.ok(Object.hasOwn(explicit, 'b'));
        assert.deepEqual(explicit, { a: 1, b: undefined });
    });

    await it('round trips present values', () => {
        assert.deepEqual(roundtrip(codecWithOptional, { a: 1, b: 'hello' }), { a: 1, b: 'hello' });
    });

    await it('still validates optional property types', () => {
        assert.throws(() => codecWithOptional.encode(bad({ a: 1, b: 5 })), mismatchError);
    });

    await it('still requires non-optional properties', () => {
        assert.throws(() => codecWithOptional.encode(bad({ b: 'x' })), mismatchError);
    });

    await it('supports objects where everything is optional', () => {
        const allOptional = Codec.strictObject({ a: Codec.uint8.optional(), b: Codec.uint8.optional() });
        assert.deepEqual(roundtrip(allOptional, {}), {});
        assert.deepEqual(roundtrip(allOptional, { b: 2 }), { b: 2 });
    });
});

await describe('Codec.object', async () => {
    const codec = Codec.object({ a: Codec.uint8 });

    await it('accepts extra properties', () => {
        assert.deepEqual(codec.encode(bad({ a: 1, extra: true })), u8(0, 1));
    });

    await it('drops extra properties on decode', () => {
        assert.deepEqual(roundtrip(codec, bad({ a: 1, extra: true })), { a: 1 });
    });

    await it('still requires declared properties', () => {
        assert.throws(() => codec.encode(bad({ extra: true })), mismatchError);
        assert.throws(() => codec.encode(bad({ a: 'x' })), mismatchError);
    });
});

await describe('Codec.intersect', async () => {
    const left = Codec.strictObject({ a: Codec.uint8 });
    const right = Codec.strictObject({ b: Codec.string });

    await it('merges the properties of each object codec', () => {
        const codec = Codec.intersect([left, right]);
        assert.deepEqual(codec.encode({ a: 1, b: 'x' }), u8(0, 1, 1, 0x78));
        assert.deepEqual(roundtrip(codec, { a: 1, b: 'x' }), { a: 1, b: 'x' });
    });

    await it('is strict when every input is strict', () => {
        const codec = Codec.intersect([left, right]);
        assert.throws(() => codec.encode(bad({ a: 1, b: 'x', c: 1 })), mismatchError);
    });

    await it('is loose when any input is loose', () => {
        const codec = Codec.intersect([left, Codec.object({ b: Codec.string })]);
        assert.deepEqual(codec.encode(bad({ a: 1, b: 'x', c: 1 })), u8(0, 1, 1, 0x78));
    });

    await it('rejects conflicting definitions of the same key', () => {
        assert.throws(
            () => Codec.intersect([left, Codec.strictObject({ a: Codec.uint8 })]),
            /conflicting definitions for key 'a'/
        );
    });

    await it('de-duplicates properties inherited through a shared parent', () => {
        const ab = Codec.intersect([left, right]);
        const codec = Codec.intersect([ab, left]);
        assert.deepEqual(roundtrip(codec, { a: 1, b: 'x' }), { a: 1, b: 'x' });
    });

    await it('only accepts object codecs', () => {
        assert.throws(() => Codec.intersect(bad<Array<ObjectCodec<{ x: string; }>>>([Codec.string])), /only supports Codec\.object/);
        assert.throws(() => Codec.intersect(bad<Array<ObjectCodec<{ x: string; }>>>([left, Codec.uint8.optional()])), /only supports Codec\.object/);
    });

    await it('works with symbol keys', () => {
        const sym = Symbol('s');
        const codec = Codec.intersect([Codec.strictObject({ [sym]: Codec.uint8 }), right]);
        assert.deepEqual(roundtrip(codec, { [sym]: 3, b: 'x' }), { [sym]: 3, b: 'x' });
    });

    await it('keeps optional properties optional', () => {
        const codec = Codec.intersect([
            Codec.strictObject({ a: Codec.uint8.optional() }),
            Codec.strictObject({ b: Codec.string })
        ]);
        assert.deepEqual(codec.encode({ b: 'x' }), u8(0, 0, 1, 0x78));
        assert.deepEqual(codec.encode({ a: 1, b: 'x' }), u8(0, 1, 1, 1, 0x78));

        const omitted = roundtrip(codec, { b: 'x' });
        assert.ok(!Object.hasOwn(omitted, 'a'));
        assert.deepEqual(omitted, { b: 'x' });
        assert.deepEqual(roundtrip(codec, { a: 1, b: 'x' }), { a: 1, b: 'x' });
        assert.deepEqual(roundtrip(codec, { a: undefined, b: 'x' }), { a: undefined, b: 'x' });
    });
});

await describe('Codec.isObject', async () => {
    await it('returns true for object, looseObject and intersect codecs', () => {
        const a = Codec.strictObject({ a: Codec.uint8 });
        const b = Codec.object({ b: Codec.uint8 });
        assert.ok(Codec.isObject(a));
        assert.ok(Codec.isObject(b));
        assert.ok(Codec.isObject(Codec.intersect([a, b])));
    });

    await it('returns false for other codecs', () => {
        assert.ok(!Codec.isObject(Codec.string));
        assert.ok(!Codec.isObject(Codec.array(Codec.uint8)));
        assert.ok(!Codec.isObject(Codec.record(Codec.string, Codec.uint8)));
        assert.ok(!Codec.isObject(Codec.union([Codec.strictObject({}), Codec.string])));
    });
});

await describe('Codec.unknown', async () => {
    const codec = Codec.unknown();

    await it('round trips primitives and singletons', () => {
        for (const value of [undefined, null, true, false, 0, 1.5, -1.5, Infinity, 'text', '', 10n, -(2n ** 80n)])
            assert.equal(roundtrip(codec, value), value);
        assert.ok(Number.isNaN(roundtrip(codec, NaN)));
    });

    await it('round trips symbols', () => {
        assert.equal(roundtrip(codec, Symbol.for('unknown.test')), Symbol.for('unknown.test'));
        assert.equal(roundtrip(codec, Symbol.iterator), Symbol.iterator);
    });

    await it('round trips arrays, objects, sets and maps (nested)', () => {
        const value = {
            list: [1, 'two', [3, null], { four: 4n }],
            set: new Set([1, 'a']),
            map: new Map<unknown, unknown>([['k', [1, 2]], [5, { nested: true }]]),
            nothing: undefined
        };
        assert.deepEqual(roundtrip(codec, value), value);
    });

    await it('round trips symbol keyed properties', () => {
        const sym = Symbol.for('unknown.key');
        assert.deepEqual(roundtrip(codec, { [sym]: 1, plain: 2 }), { [sym]: 1, plain: 2 });
    });

    await it('round trips dates, bytes and temporal values', () => {
        const date = new Date('2024-01-01T00:00:00.000Z');
        assert.equal((roundtrip(codec, date) as Date).getTime(), date.getTime());
        assert.deepEqual(roundtrip(codec, u8(1, 2, 3)), u8(1, 2, 3));

        const plainDate = Temporal.PlainDate.from('2024-02-29');
        const decoded = roundtrip(codec, plainDate);
        assert.ok(decoded instanceof Temporal.PlainDate);
        assert.ok(decoded.equals(plainDate));

        const instant = Temporal.Instant.from('2024-01-02T03:04:05.123456789Z');
        const decodedInstant = roundtrip(codec, instant);
        assert.ok(decodedInstant instanceof Temporal.Instant);
        assert.ok(decodedInstant.equals(instant));
    });

    await it('rejects values no codec handles', () => {
        assert.throws(() => codec.encode(Symbol('local')), mismatchError);
    });

    await it('with includePrimitives: false only supports the supplied codecs', () => {
        const neverCodec = Codec.unknown({ includePrimitives: false, codecs: [] });
        assert.throws(() => neverCodec.encode({}), mismatchError);
        assert.throws(() => neverCodec.encode([]), mismatchError);
        assert.throws(() => neverCodec.encode(new Set()), mismatchError);
        assert.throws(() => neverCodec.encode(new Map()), mismatchError);
        assert.throws(() => neverCodec.encode('text'), mismatchError);
        assert.throws(() => neverCodec.encode(1), mismatchError);

        const withPrimitives = Codec.unknown({ includePrimitives: false, codecs: [Codec.string, Codec.uint8] });
        assert.deepEqual(roundtrip(withPrimitives, 5), 5);
        assert.deepEqual(roundtrip(withPrimitives, 'abc'), 'abc');

        const jsonish = Codec.unknown({
            includePrimitives: false,
            codecs: [
                Codec.number,
                Codec.boolean,
                Codec.string,
                Codec.null,
                Codec.lazy(() => jsonish).array(),
                Codec.record(
                    Codec.string,
                    Codec.lazy(() => jsonish)
                )
            ]
        });
        assert.deepEqual(roundtrip(jsonish, { foo: 123 }), { foo: 123 });
        const v = {
            string: 'string',
            number: 123,
            boolean: true,
            null: null,
            array: [
                'string',
                123,
                true,
                null,
                [
                    'cool'
                ],
                {
                    string: 'string',
                    number: 123,
                    boolean: true,
                    null: null,
                    array: [
                        'string',
                        123,
                        true,
                        null,
                        [
                            'cool'
                        ],
                        {

                        }
                    ]
                }
            ]
        };
        assert.deepEqual(roundtrip(jsonish, v), v);
    });

    await it('supports additional codecs alongside the primitive ones', () => {
        const urlCodec = Codec.stringify(URL);
        const withUrl = Codec.unknown({ codecs: [urlCodec] });
        const result = roundtrip(withUrl, new URL('https://example.com/')) as URL;
        assert.ok(result instanceof URL);
        assert.equal(result.href, 'https://example.com/');
    });

    await it('Rejects non-plain objects when not given a codec for that type.', () => {
        const codec = Codec.unknown();
        const value = { abc: 123 };
        assert.throws(() => codec.encode(new URL('https://example.com/')), mismatchError);
        assert.deepEqual(roundtrip(codec, value), value);
        Reflect.setPrototypeOf(value, null);
        assert.throws(() => codec.encode(value), mismatchError);
        Reflect.setPrototypeOf(value, URL.prototype);
        assert.throws(() => codec.encode(value), mismatchError);
        Reflect.setPrototypeOf(value, Object.prototype);
        assert.deepEqual(roundtrip(codec, value), value);
    });

    await it('prefers supplied codecs over the built in ones', () => {
        const codec = Codec.unknown({ codecs: [Codec.uint8] });
        assert.deepEqual(codec.encode(5), u8(0, 5));
        assert.equal(roundtrip(codec, 5), 5);
        // falls back to the built in number codec when the supplied codec rejects the value
        assert.equal(roundtrip(codec, 300), 300);
        assert.equal(roundtrip(codec, 1.5), 1.5);
    });

    await it('preserves shared references', () => {
        const codec = Codec.unknown();
        const shared = { x: 1 };
        const result = roundtrip(codec, [shared, shared]) as unknown[];
        assert.equal(result[0], result[1]);
        assert.deepEqual(result[0], { x: 1 });
    });

    await it('preserves cyclic references', () => {
        const codec = Codec.unknown();

        const array: unknown[] = [];
        array.push(array);
        const arrayResult = roundtrip(codec, array) as unknown[];
        assert.equal(arrayResult[0], arrayResult);

        const record: Record<string, unknown> = {};
        record.self = record;
        const recordResult = roundtrip(codec, record) as Record<string, unknown>;
        assert.equal(recordResult.self, recordResult);
    });

    await it('rejects invalid dates', () => {
        assert.throws(() => Codec.unknown().encode(new Date('nope')), mismatchError);
    });
});

await describe('Recursive values', async () => {
    interface Node { name: string; next?: Node; other?: Node; }
    const node: Codec<Node> = Codec.strictObject({
        name: Codec.string,
        next: Codec.lazy(() => node).optional(),
        other: Codec.lazy(() => node).optional()
    });

    await it('round trips values without any repeats', () => {
        assert.deepEqual(roundtrip(Codec.array(Codec.uint8), [1, 2, 3]), [1, 2, 3]);
        assert.deepEqual(roundtrip(node, { name: 'a', next: { name: 'b' } }), { name: 'a', next: { name: 'b' } });
    });

    await it('writes an index rather than the value when it is seen again', () => {
        const codec = Codec.array(Codec.array(Codec.uint8));
        const ab = [1, 2];
        const cd = [3];
        // outer(new) len=2, inner(new) len=2 [1, 2], then a reference to the first inner array (header 1)
        assert.deepEqual(codec.encode([ab, ab]), u8(0, 2, 0, 2, 1, 2, 1));
        const result = roundtrip(codec, [ab, cd, ab, cd]);
        assert.deepEqual(result, [ab, cd, ab, cd]);
        assert.equal(result[0], result[2]);
        assert.equal(result[1], result[3]);
    });

    await it('preserves shared object references', () => {
        const shared = { name: 'shared' };
        const result = roundtrip(node, { name: 'root', next: shared, other: shared });
        assert.equal(result.next, result.other);
        assert.deepEqual(result.next, { name: 'shared' });
    });

    await it('does not merge equal but distinct objects', () => {
        const result = roundtrip(node, { name: 'root', next: { name: 'x' }, other: { name: 'x' } });
        assert.notEqual(result.next, result.other);
        assert.deepEqual(result.next, result.other);
    });

    await it('encodes self referential objects', () => {
        const self: Node = { name: 'self' };
        self.next = self;
        const result = roundtrip(node, self);
        assert.equal(result.name, 'self');
        assert.equal(result.next, result);
    });

    await it('encodes mutually referential objects', () => {
        const a: Node = { name: 'a' };
        const b: Node = { name: 'b', next: a };
        a.next = b;
        b.other = b;
        const result = roundtrip(node, a);
        assert.equal(result.name, 'a');
        assert.equal(result.next?.name, 'b');
        assert.equal(result.next.next, result);
        assert.equal(result.next.other, result.next);
    });

    await it('encodes cyclic arrays, sets, maps, records and tuples', () => {
        type Arr = Arr[];
        const arr: Codec<Arr> = Codec.array(Codec.lazy(() => arr));
        const a: Arr = [];
        a.push(a, [a]);
        const ra = roundtrip(arr, a);
        assert.equal(ra[0], ra);
        assert.equal(ra[1][0], ra);

        type S = Set<S>;
        const set: Codec<S> = Codec.set(Codec.lazy(() => set));
        const s: S = new Set();
        s.add(s);
        const rs = roundtrip(set, s);
        assert.ok(rs.has(rs));

        type M = Map<string, M>;
        const map: Codec<M> = Codec.map(Codec.string, Codec.lazy(() => map));
        const m: M = new Map();
        m.set('me', m);
        const rm = roundtrip(map, m);
        assert.equal(rm.get('me'), rm);

        type R = { [key: string]: R; };
        const rec: Codec<R> = Codec.record(Codec.string, Codec.lazy(() => rec));
        const r: R = {};
        r['me'] = r;
        const rr = roundtrip(rec, r);
        assert.equal(rr['me'], rr);

        type T = readonly [T | undefined];
        const tup: Codec<T> = Codec.tuple([Codec.lazy(() => tup).optional()]);
        const t: [T | undefined] = [undefined];
        t[0] = t;
        const rt = roundtrip(tup, t);
        assert.equal(rt[0], rt);
    });

    await it('encodes cycles through different container types', () => {
        interface Holder { items: Map<string, Holder[]>; }
        const holder: Codec<Holder> = Codec.strictObject({
            items: Codec.map(Codec.string, Codec.array(Codec.lazy(() => holder)))
        });
        const h: Holder = { items: new Map() };
        h.items.set('self', [h, h]);
        const result = roundtrip(holder, h);
        const list = result.items.get('self')!;
        assert.equal(list.length, 2);
        assert.equal(list[0], result);
        assert.equal(list[1], result);
    });

    await it('encodes cycles inside Codec.unknown-like unions', () => {
        type Json = null | number | Json[];
        const json: Codec<Json> = Codec.union([Codec.null, Codec.number, Codec.array(Codec.lazy(() => json))]);
        const v: Json[] = [1];
        v.push(v);
        const result = roundtrip(json, v) as Json[];
        assert.equal(result[0], 1);
        assert.equal(result[1], result);
    });

    await it('does not fall over on the same value reached through different codecs', () => {
        const shared = [1, 2];
        const codec = Codec.tuple([Codec.array(Codec.uint8), Codec.array(Codec.uint16)]);
        const result = roundtrip(codec, [shared, shared]);
        assert.deepEqual(result, [[1, 2], [1, 2]]);
        assert.notEqual(result[0], result[1]);
    });

    await it('still validates values', () => {
        assert.throws(() => node.encode(bad({ name: 1 })), mismatchError);
        const bad2: Node = { name: 'x' };
        bad2.next = bad2;
        bad2.other = bad({ name: 5 });
        assert.throws(() => node.encode(bad2), mismatchError);
    });

    await it('does not skip validation after a failed union branch', () => {
        const inner = Codec.strictObject({ v: Codec.uint8 });
        const codec = Codec.union([
            Codec.tuple([inner, Codec.string]),
            Codec.tuple([inner, Codec.uint8])
        ]);
        const shared = { v: 1 };
        assert.deepEqual(roundtrip(codec, [shared, 3] as const), [shared, 3]);
        assert.throws(() => codec.encode(bad([{ v: 'bad' }, 3])), mismatchError);
    });

    await it('tracks each recursive codec separately', () => {
        const a = Codec.array(Codec.uint8);
        const b = Codec.array(Codec.uint8);
        const codec = Codec.tuple([a, b, a, b]);
        const x = [7];
        const result = roundtrip(codec, [x, x, x, x]);
        assert.equal(result[0], result[2]);
        assert.equal(result[1], result[3]);
        assert.notEqual(result[0], result[1]);
        // tuple(new), a(new) [7], b(new) [7], ref a, ref b
        assert.deepEqual(codec.encode([x, x, x, x]), u8(0, 0, 1, 7, 0, 1, 7, 1, 1));
    });

    await it('supports custom recursive codecs', () => {
        interface Tree { readonly label: string; readonly kids: Tree[]; }
        const tree: Codec<Tree> = Codec.recursive<Tree>({
            test: (v, ctx) => typeof (v as Tree).label === 'string' && Codec.array(Codec.lazy(() => tree)).encoder.test((v as Tree).kids, ctx),
            measure: (v, ctx) => Codec.string.encoder.measure(v.label, ctx) + kids.encoder.measure(v.kids, ctx),
            create: () => ({ label: '', kids: [] }),
            populate: (v, b, ctx) => {
                (v as { label: string; }).label = Codec.string.encoder.read(b, ctx);
                v.kids.push(...kids.encoder.read(b, ctx));
            },
            write: (v, b, ctx) => {
                Codec.string.encoder.write(v.label, b, ctx);
                kids.encoder.write(v.kids, b, ctx);
            }
        });
        const kids = Codec.array(Codec.lazy(() => tree));
        const root: Tree = { label: 'root', kids: [] };
        root.kids.push({ label: 'a', kids: [root] }, { label: 'b', kids: [] });
        const result = roundtrip(tree, root);
        assert.equal(result.label, 'root');
        assert.equal(result.kids[0].kids[0], result);
        assert.equal(result.kids[1].label, 'b');
    });

    await it('rejects out of range indexes on decode', () => {
        assert.throws(() => Codec.array(Codec.uint8).decode(u8(5)), /Unknown backref index/);
    });

    await it('rejects references that do not belong to the same codec on decode', () => {
        const array = Codec.array(Codec.uint8);
        const codec = Codec.tuple([array, array]);
        // tuple(new), array(new) len 0, then a reference to the first array.
        const result = codec.decode(u8(0, 0, 0, 1));
        assert.deepEqual(result, [[], []]);
        assert.equal(result[0], result[1]);
        // Each codec numbers its own values, so there is no second array to refer to.
        assert.throws(() => codec.decode(u8(0, 0, 0, 2)), /Unknown backref index/);
        // The first array belongs to a different codec to the one that is reading the second.
        assert.throws(() => Codec.tuple([array, Codec.array(Codec.uint8)]).decode(u8(0, 0, 0, 1)), /Unknown backref index/);
    });

    await it('works through a transform when there is a cycle around it.', () => {
        interface Outer {
            transform: Transform;
        }
        interface Transform {
            inner: Inner;
        }
        interface Inner {
            outer: Outer;
        }

        const outer: Outer = { transform: null! };
        const inner: Inner = { outer };
        const transform: Transform = { inner };
        outer.transform = transform;

        const outerCodec: Codec<Outer> = Codec.strictObject({
            transform: Codec.lazy(() => transformCodec)
        });
        const innerCodec: Codec<Inner> = Codec.strictObject({
            outer: outerCodec
        });
        const transformCodec: Codec<Transform> = innerCodec.transform({
            test: v => typeof v === 'object' && v !== null && 'inner' in v,
            encode: v => v.inner,
            decode: inner => ({ inner })
        });

        const roundTripped = roundtrip(outerCodec, outer);
        const repeat = roundTripped.transform.inner.outer;
        for (const [source, root, nested, keys] of [
            [outer, roundTripped, repeat, ['transform']],
            [transform, roundTripped.transform, repeat.transform, ['inner']],
            [inner, roundTripped.transform.inner, repeat.transform.inner, ['outer']]
        ] as const) {
            assert.notEqual(source, root);
            assert.notEqual(source, nested);
            assert.equal(root, nested);
            assert.deepEqual(Reflect.ownKeys(root), keys);
            assert.equal(Reflect.getPrototypeOf(root), Object.prototype);
        }
    });

    await it('works through a transform when there is no cycle', () => {
        const shared = new Date(5);
        const codec = Codec.array(Codec.date);
        const result = roundtrip(codec, [shared, shared]);
        assert.equal(result[0].getTime(), 5);
        assert.equal(result[1].getTime(), 5);
    });

    await it('still decodes shared values inside a transform', () => {
        const shared = [1];
        const codec = Codec.array(Codec.array(Codec.uint8).transform<number[]>({
            test: Array.isArray,
            encode: v => v,
            decode: v => v
        }));
        assert.deepEqual(roundtrip(codec, [shared, shared]), [[1], [1]]);
    });

    await it('rejects a reference to a value that is still being created', () => {
        const codec: Codec<object> = Codec.recursive<object>({
            test: () => true,
            measure: () => 0,
            create: (b, ctx) => codec.encoder.read(b, ctx),
            populate: () => { },
            write: () => { }
        });
        // header 0 = a new value (slot 0 is allocated), then create() reads header 1 = a reference to slot 0, which has no value yet.
        assert.throws(() => codec.decode(u8(0, 1)), /cannot refer to itself in its own constructor/);
    });

    await it('rejects primitives', () => {
        const codec = Codec.recursive<object>({
            test: () => true,
            measure: () => 0,
            create: () => ({}),
            populate: () => { },
            write: () => { }
        });
        assert.throws(() => codec.encode(bad(1)), mismatchError);
        assert.throws(() => codec.encode(bad('x')), mismatchError);
        assert.throws(() => codec.encode(bad(null)), mismatchError);
        assert.deepEqual(codec.encode({}), u8(0));
    });
});

await describe('Codec.never', async () => {
    await it('rejects every value', () => {
        for (const value of [undefined, null, 0, '', {}, []])
            assert.throws(() => Codec.never.encode(bad(value)), mismatchError);
    });

    await it('cannot be decoded', () => {
        assert.throws(() => Codec.never.decode(u8()), /Codec\.never cannot read anything/);
    });

    await it('measure and write always throw', () => {
        const { measure, write } = Codec.never.encoder;
        const ctx = new CodecContext();
        assert.throws(() => measure(bad(1), ctx), /Codec\.never cannot measure anything/);
        assert.throws(() => write(bad(1), new ByteCursor(new Uint8Array(1)), ctx), /Codec\.never cannot write anything/);
    });

    await it('never matches inside a union', () => {
        const codec = Codec.union([Codec.never, Codec.uint8]);
        assert.deepEqual(codec.encode(5), u8(1, 5));
        assert.equal(roundtrip(codec, 5), 5);
    });
});

await describe('Codec.isLiteral', async () => {
    await it('is true for literal codecs and the pre-registered singletons', () => {
        assert.ok(Codec.isLiteral(Codec.literal('a')));
        assert.ok(Codec.isLiteral(Codec.literal({})));
        assert.ok(Codec.isLiteral(Codec.undefined));
        assert.ok(Codec.isLiteral(Codec.null));
        assert.ok(Codec.isLiteral(Codec.true));
        assert.ok(Codec.isLiteral(Codec.false));
    });

    await it('is false for everything else', () => {
        assert.ok(!Codec.isLiteral(Codec.string));
        assert.ok(!Codec.isLiteral(Codec.void));
        assert.ok(!Codec.isLiteral(Codec.never));
        assert.ok(!Codec.isLiteral(Codec.enum(['a', 'b'] as const)));
        assert.ok(!Codec.isLiteral(Codec.strictObject({})));
    });
});

await describe('Codec.refine', async () => {
    const even = Codec.refine(Codec.uint8, v => v % 2 === 0);

    await it('accepts values passing the filter and rejects those that fail', () => {
        assert.equal(roundtrip(even, 4), 4);
        assert.throws(() => even.encode(3), mismatchError);
    });

    await it('still applies the underlying codec', () => {
        assert.throws(() => even.encode(bad('x')), mismatchError);
        assert.throws(() => even.encode(256), mismatchError);
    });

    await it('does not change the wire format', () => {
        assert.deepEqual(even.encode(4), Codec.uint8.encode(4));
    });

    await it('does not call the filter when the underlying codec rejects the value', () => {
        let calls = 0;
        const codec = Codec.uint8.refine(() => {
            calls++;
            return true;
        });
        assert.throws(() => codec.encode(bad('x')), mismatchError);
        assert.equal(calls, 0);
    });

    await it('the static and instance forms are equivalent', () => {
        const filter = (v: number): boolean => v > 10;
        assert.deepEqual(Codec.refine(Codec.uint8, filter).encode(11), Codec.uint8.refine(filter).encode(11));
        assert.throws(() => Codec.refine(Codec.uint8, filter).encode(5), mismatchError);
        assert.throws(() => Codec.uint8.refine(filter).encode(5), mismatchError);
    });

    await it('supports type guards', () => {
        const ab = Codec.string.refine((v): v is 'a' | 'b' => v === 'a' || v === 'b');
        assert.equal(roundtrip(ab, 'a'), 'a');
        assert.throws(() => ab.encode(bad('c')), mismatchError);
    });

    await it('can be chained, with every filter applying', () => {
        const codec = Codec.uint8.refine(v => v > 10).refine(v => v < 20);
        assert.equal(roundtrip(codec, 15), 15);
        assert.throws(() => codec.encode(5), mismatchError);
        assert.throws(() => codec.encode(25), mismatchError);
    });

    await it('influences which union member is selected', () => {
        const codec = Codec.union([Codec.uint8.refine(v => v < 10), Codec.uint8]);
        assert.deepEqual(codec.encode(5), u8(0, 5));
        assert.deepEqual(codec.encode(50), u8(1, 50));
    });
});

await describe('Codec.instanceOf', async () => {
    class Money {
        public readonly cents: bigint;
        public readonly currency: string;
        public constructor(cents: bigint, currency: string) {
            this.cents = cents;
            this.currency = currency;
        }
    }

    const money = Codec.instanceOf(
        Money,
        v => ({ cents: v.cents, currency: v.currency }),
        d => new Money(d.cents, d.currency)
    );

    await it('round trips class instances through the default data codec', () => {
        const result = roundtrip(money, new Money(1234n, 'GBP'));
        assert.ok(result instanceof Money);
        assert.equal(result.cents, 1234n);
        assert.equal(result.currency, 'GBP');
    });

    await it('default data codec handles nested class data', () => {
        class Holder {
            public readonly data: unknown;
            public constructor(data: unknown) {
                this.data = data;
            }
        }
        const codec = Codec.instanceOf(
            Holder,
            v => v.data as { [key: string]: never; },
            d => new Holder(d)
        );
        const data = { a: 'text', b: 1.5, c: true, d: 10n, e: null, f: undefined, g: [1, 'two', [null]], h: { i: { j: false } } };
        assert.deepEqual(roundtrip(codec, new Holder(data)).data, data);
    });

    await it('rejects values that are not instances of the class', () => {
        assert.throws(() => money.encode(bad({ cents: 1n, currency: 'GBP' })), mismatchError);
        assert.throws(() => money.encode(bad(null)), mismatchError);
    });

    await it('calls the deconstructor once per encode', () => {
        let calls = 0;
        const counted = Codec.instanceOf(
            Money,
            v => {
                calls++;
                return { cents: v.cents, currency: v.currency };
            },
            d => new Money(d.cents, d.currency)
        );
        counted.encode(new Money(1n, 'USD'));
        assert.equal(calls, 1);
    });

    await it('uses the supplied data codec', () => {
        class Counter {
            public readonly value: number;
            public constructor(value: number) {
                this.value = value;
            }
        }
        const codec = Codec.instanceOf(Counter, v => v.value, v => new Counter(v), Codec.uint16);
        assert.deepEqual(codec.encode(new Counter(0x0102)), u8(1, 2));
        assert.equal(codec.decode(u8(1, 2)).value, 0x0102);
    });

    await it('supports abstract classes and accepts subclasses', () => {
        abstract class Base {
            public readonly id: number;
            public constructor(id: number) {
                this.id = id;
            }
        }
        class Derived extends Base { }
        const codec = Codec.instanceOf(Base, v => v.id, id => new Derived(id), Codec.uint8);
        const result = roundtrip(codec, new Derived(7));
        assert.ok(result instanceof Derived);
        assert.equal(result.id, 7);
    });
});

await describe('Codec.buffer', async () => {
    await it('uses the same wire format as Codec.bufferView', () => {
        const view = new Uint16Array([1, 2, 3]);
        assert.deepEqual(Codec.buffer.encode(view), Codec.bufferView.encode(view));
    });

    await it('encodes the raw bytes of any ArrayBufferView, respecting offset and length', () => {
        const backing = u8(0, 1, 2, 3, 4, 5);
        assert.deepEqual(Codec.buffer.encode(backing.subarray(2, 5)), u8(3, 2, 3, 4));
        assert.deepEqual(Codec.buffer.encode(new DataView(new ArrayBuffer(3))), u8(3, 0, 0, 0));

        const words = new Uint16Array([1, 2]);
        const encoded = Codec.buffer.encode(words);
        assert.equal(encoded[0], 4);
        assert.deepEqual(encoded.subarray(1), new Uint8Array(words.buffer));
    });

    await it('decodes into a Uint8Array copy that does not alias the source buffer', () => {
        const source = u8(2, 7, 8);
        const result = Codec.buffer.decode(source) as Uint8Array;
        assert.ok(result instanceof Uint8Array);
        assert.deepEqual(result, u8(7, 8));
        result[0] = 99;
        assert.equal(source[1], 7);
    });

    await it('rejects values that are not ArrayBuffer views', () => {
        assert.throws(() => Codec.buffer.encode(bad(new ArrayBuffer(1))), mismatchError);
        assert.throws(() => Codec.buffer.encode(bad([1])), mismatchError);
    });
});

await describe('Codec.taggedUnion', async () => {
    const a = Codec.strictObject({ type: Codec.literal('a'), x: Codec.uint8 });
    const b = Codec.strictObject({ type: Codec.literal('b'), y: Codec.string });
    const codec = Codec.taggedUnion('type', [a, b]);

    await it('encodes the tag group, the member index and then the object', () => {
        assert.deepEqual(codec.encode({ type: 'a', x: 7 }), u8(0, 0, 0, 7));
        assert.deepEqual(codec.encode({ type: 'b', y: 'hi' }), u8(1, 0, 0, 2, 0x68, 0x69));
    });

    await it('round trips every member', () => {
        assert.deepEqual(roundtrip(codec, { type: 'a', x: 7 }), { type: 'a', x: 7 });
        assert.deepEqual(roundtrip(codec, { type: 'b', y: 'hi' }), { type: 'b', y: 'hi' });
    });

    await it('rejects unknown tags, missing tags and non-objects', () => {
        assert.throws(() => codec.encode(bad({ type: 'c' })), mismatchError);
        assert.throws(() => codec.encode(bad({ x: 1 })), mismatchError);
        assert.throws(() => codec.encode(bad(null)), mismatchError);
        assert.throws(() => codec.encode(bad('a')), mismatchError);
        assert.throws(() => codec.encode(bad(1)), mismatchError);
    });

    await it('rejects values whose body does not match the member selected by the tag', () => {
        assert.throws(() => codec.encode(bad({ type: 'a' })), mismatchError);
        assert.throws(() => codec.encode(bad({ type: 'a', x: 'nope' })), mismatchError);
        assert.throws(() => codec.encode(bad({ type: 'a', y: 'hi' })), mismatchError);
        assert.throws(() => codec.encode(bad({ type: 'a', x: 1, extra: true })), mismatchError);
    });

    await it('throws on unknown discriminators when decoding', () => {
        assert.throws(() => codec.decode(u8(5)), /Unknown union discriminator: 5/);
    });

    await it('measure and write throw for unknown tags', () => {
        const { measure, write } = codec.encoder;
        const ctx = new CodecContext();
        assert.throws(() => measure(bad({ type: 'zzz' }), ctx), /Unknown union entry/);
        assert.throws(() => write(bad({ type: 'zzz' }), new ByteCursor(new Uint8Array(4)), ctx), /Unknown union entry/);
    });

    await it('supports several members sharing the same tag value', () => {
        const withNumber = Codec.strictObject({ kind: Codec.literal('a'), n: Codec.uint8 });
        const withString = Codec.strictObject({ kind: Codec.literal('a'), s: Codec.string });
        const shared = Codec.taggedUnion('kind', [withNumber, withString]);
        assert.deepEqual(shared.encode({ kind: 'a', n: 3 }), u8(0, 0, 0, 3));
        assert.deepEqual(shared.encode({ kind: 'a', s: 'x' }), u8(0, 1, 0, 1, 0x78));
        assert.deepEqual(roundtrip(shared, { kind: 'a', n: 3 }), { kind: 'a', n: 3 });
        assert.deepEqual(roundtrip(shared, { kind: 'a', s: 'x' }), { kind: 'a', s: 'x' });
    });

    await it('supports a member whose tag is a union of literals', () => {
        const ab = Codec.strictObject({ kind: Codec.enum(['a', 'b'] as const), x: Codec.uint8 });
        const c = Codec.strictObject({ kind: Codec.literal('c'), y: Codec.string });
        const multi = Codec.taggedUnion('kind', [ab, c]);
        assert.deepEqual(multi.encode({ kind: 'a', x: 1 }), u8(0, 0, 0, 0, 1));
        assert.deepEqual(multi.encode({ kind: 'b', x: 2 }), u8(1, 0, 0, 1, 2));
        assert.deepEqual(multi.encode({ kind: 'c', y: 'z' }), u8(2, 0, 0, 1, 0x7A));
        for (const value of [{ kind: 'a', x: 1 }, { kind: 'b', x: 2 }, { kind: 'c', y: 'z' }] as const)
            assert.deepEqual(roundtrip(multi, value), value);
    });

    await it('supports symbol keys', () => {
        const kind = Symbol('kind');
        const sa = Codec.strictObject({ [kind]: Codec.literal('a'), x: Codec.uint8 });
        const sb = Codec.strictObject({ [kind]: Codec.literal('b'), y: Codec.string });
        const symbolic = Codec.taggedUnion(kind, [sa, sb]);
        assert.deepEqual(roundtrip(symbolic, { [kind]: 'a', x: 1 }), { [kind]: 'a', x: 1 });
        assert.deepEqual(roundtrip(symbolic, { [kind]: 'b', y: 'q' }), { [kind]: 'b', y: 'q' });
        assert.throws(() => symbolic.encode(bad({ [kind]: 'c' })), mismatchError);
    });

    await it('supports intersected and loose object codecs', () => {
        const merged = Codec.intersect([Codec.strictObject({ type: Codec.literal('m') }), Codec.strictObject({ x: Codec.uint8 })]);
        const loose = Codec.object({ type: Codec.literal('l') });
        const mixed = Codec.taggedUnion('type', [merged, loose]);
        assert.deepEqual(roundtrip(mixed, { type: 'm', x: 5 }), { type: 'm', x: 5 });
        assert.deepEqual(roundtrip(mixed, bad({ type: 'l', extra: 1 })), { type: 'l' });
    });

    await it('an empty tagged union rejects everything', () => {
        const empty = Codec.taggedUnion('type', []);
        assert.throws(() => empty.encode(bad({ type: 'a' })), mismatchError);
    });

    await it('throws when constructed from codecs that are not suitable', () => {
        const message = /requires that all codecs are Codec\.object/;
        // not an object codec
        assert.throws(() => Codec.taggedUnion('type', bad<never>([Codec.string])), message);
        // object codec without the key
        assert.throws(() => Codec.taggedUnion('type', bad<never>([Codec.strictObject({ other: Codec.literal('a') })])), message);
        // key is not a literal
        assert.throws(() => Codec.taggedUnion('type', [Codec.strictObject({ type: Codec.string })]), message);
        // key is a union containing a non-literal
        assert.throws(() => Codec.taggedUnion('type', [
            Codec.strictObject({ type: Codec.union([Codec.literal('a'), Codec.string]) })
        ]), message);
    });
});

await describe('Wrapped codecs are not recognised as object / optional / literal codecs', async () => {
    // Wrapping a codec (refine, transform, ...) produces a new encoder, which is deliberately not tagged
    // as an object / optional / literal so that custom codec builders behave the same as the built in ones.
    await it('a refined object codec is not an object codec', () => {
        const refined = Codec.strictObject({ a: Codec.uint8 }).refine(() => true);
        assert.ok(!Codec.isObject(refined));
        assert.throws(() => Codec.intersect([bad(refined)]), /only supports Codec\.object/);
    });

    await it('a refined object codec cannot be used in a tagged union', () => {
        const refined = Codec.strictObject({ type: Codec.literal('a') }).refine(() => true);
        assert.throws(() => Codec.taggedUnion('type', [refined as ObjectCodec<{ type: 'a'; }>]), /requires that all codecs are Codec\.object/);
    });

    await it('a refined optional codec is not an optional codec', () => {
        const refined = Codec.uint8.optional().refine(() => true);
        assert.ok(!Codec.isOptional(refined));
    });

    await it('a property whose codec was wrapped is required, even if the wrapped codec accepts undefined', () => {
        const refined = Codec.uint8.optional().refine(() => true);
        const codec = Codec.strictObject({ a: refined });
        assert.throws(() => codec.encode(bad({})), mismatchError);
        assert.deepEqual(roundtrip(codec, { a: undefined }), { a: undefined });
    });

    await it('a refined literal codec is not a literal codec', () => {
        assert.ok(!Codec.isLiteral(Codec.literal('a').refine(() => true)));
    });

    await it('a transformed object codec is not an object codec', () => {
        const transformed = Codec.strictObject({ a: Codec.uint8 }).transform<{ a: number; }>({
            test: () => true,
            encode: v => v,
            decode: v => v
        });
        assert.ok(!Codec.isObject(transformed));
    });
});
