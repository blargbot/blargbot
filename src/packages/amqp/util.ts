import type { ImplicitArrayBuffer } from 'node:buffer';

import z from 'zod';

import { AmqpMessage } from './AmqpMessage.js';

export function cleanType<Schema extends z.ZodType>(schema: Schema): z.ZodType<Schema['_zod']['output'], Schema['_zod']['input']> {
    return schema;
}

export function takeBytes(source: Uint8Array, count: number): [taken: Uint8Array<ArrayBuffer>, remain: Uint8Array<ArrayBuffer>] {
    if (source.byteLength < count)
        throw new Error(`Buffer too small. Attempted to take ${count} bytes, but only ${source.byteLength} are available.`);

    return [source.slice(0, count), source.slice(count)];
}

export function asUint8Array<Array extends ArrayBufferLike>(buffer: Buffer<Array>): Uint8Array<ArrayBuffer> {
    if (buffer.buffer instanceof ArrayBuffer)
        return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    return new Uint8Array(buffer);
}

export function jsonToBuffer(value: unknown, encoding?: BufferEncoding, replacer?: <T>(this: T, key: string & keyof T, value: unknown) => unknown): Uint8Array<ArrayBuffer> {
    return stringToBuffer(JSON.stringify(value, replacer), encoding);
}

export function bufferToJson(value: Uint8Array, encoding?: BufferEncoding, reviver?: <T>(this: T, key: string & keyof T, value: unknown) => unknown): JToken {
    return JSON.parse(bufferToString(value, encoding), reviver) as JToken;
}

export function stringToBuffer(value: string, encoding?: BufferEncoding): Uint8Array<ArrayBuffer> {
    return asUint8Array(Buffer.from(value, encoding));
}

export function bufferToString(value: Uint8Array, encoding?: BufferEncoding): string {
    return asBuffer(value).toString(encoding);
}

export function asBuffer<Array extends ArrayBufferLike>(chunk: Uint8Array<Array>): Buffer<ImplicitArrayBuffer<Array>> {
    return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
}

export function amqpJsonCodec<Type>(definition: z.ZodType<Type>): z.ZodType<Type, AmqpMessage> {
    return z.compile(z.codec(
        AmqpMessage,
        definition,
        {
            encode(value) {
                return {
                    content: jsonToBuffer(value, undefined, encodeJson),
                    properties: {
                        contentType: 'application/json',
                        contentEncoding: 'utf-8' as const
                    }
                };
            },
            decode(value) {
                return definition.decode(bufferToJson(value.content, value.properties.contentEncoding, decodeJson));
            }
        }
    ));
}

export function inferReturnType<Fn extends (this: never, ...args: never) => unknown>(impl: Fn): Fn {
    return impl;
}

interface JsonEncoder {
    key: string;
    test: (value: unknown) => boolean;
    encode: (value: unknown) => unknown;
    decode: (value: unknown) => unknown;
}
function makeEncoder<const Key extends string, Type, Encoded extends JToken>(
    key: Key,
    test: (value: unknown) => value is Type,
    encode: (value: Type) => Encoded,
    decode: (value: Encoded) => Type
): JsonEncoder {
    return {
        key,
        test,
        encode: encode as never,
        decode: decode as never
    };
}
const jsonEncoders = [
    makeEncoder('bigint', v => typeof v === 'bigint', String, BigInt),
    temporalEncoder('instant', Temporal.Instant),
    temporalEncoder('time', Temporal.PlainTime),
    temporalEncoder('date', Temporal.PlainDate),
    temporalEncoder('datetime', Temporal.PlainDateTime),
    temporalEncoder('datetimezone', Temporal.ZonedDateTime),
    temporalEncoder('duration', Temporal.Duration),
    makeEncoder('set', v => v instanceof Set, v => [...v] as JToken[], arr => new Set(arr)),
    makeEncoder('map', v => v instanceof Map, v => [...v] as Array<[JToken, JToken]>, arr => new Map(arr)),
    makeEncoder('old_date', v => v instanceof Date, v => v.toISOString(), v => new Date(v)),
    makeEncoder('registered_symbol', (v): v is symbol => typeof v === 'symbol' && Symbol.keyFor(v) !== undefined, v => Symbol.keyFor(v)!, Symbol.for),
    makeEncoder('wellknown_symbol', (v): v is symbol => typeof v === 'symbol' && wellKnownSymbolValues.has(v), v => wellKnownSymbolValues.get(v)!, v => wellKnownSymbolNames.get(v)!)
];

const wellKnownSymbolNames = new Map(Object.entries(Symbol).filter((x): x is [keyof SymbolConstructor, symbol] => typeof x[1] === 'symbol'));
const wellKnownSymbolValues = new Map(wellKnownSymbolNames.entries().map(x => [x[1], x[0]] as const));

type TaggedValue = { $type: string; $value: unknown; };
function isTaggedValue(value: unknown): value is TaggedValue {
    return typeof value === 'object'
        && value !== null
        && '$type' in value
        && '$value' in value
        && typeof value.$type === 'string';
}

function encodeJson<T>(this: T, key: string & keyof T, value: unknown): unknown {
    const raw = this[key];
    for (const encoder of jsonEncoders)
        if (encoder.test(raw))
            return { $type: encoder.key, $value: encoder.encode(raw) };
    return value;
}

function temporalEncoder<const Key extends string, Type>(key: Key, type: {
    new(...args: never): Type;
    from(value: string): Type;
}): JsonEncoder {
    return makeEncoder(key, (v): v is Type => v instanceof type, String, v => type.from(v));
}

const encoderLookup = new Map(jsonEncoders.map(x => [x.key, x]));
function decodeJson<T>(this: T, _key: string & keyof T, value: unknown): unknown {
    if (!isTaggedValue(value))
        return value;

    const encoder = encoderLookup.get(value.$type);
    if (encoder === undefined)
        return value;

    return encoder.decode(value.$value);
}
