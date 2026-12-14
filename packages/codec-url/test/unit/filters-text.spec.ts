/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    SchemaRegistry,
    defineQuery,
    defineSchema,
} from '@rapiq/core';
import type { IFilter, IQuery, ObjectLiteral } from '@rapiq/core';
import { URL_SIMPLE_CODEC, createURLCodec } from '../../src';
import type { URLCodecEncodeOptions } from '../../src';

const registry = new SchemaRegistry();

registry.add(defineSchema<ObjectLiteral>({
    name: 'run',
    types: { age: 'integer' },
    filters: { allowed: ['age', 'code'] },
}));

const codec = createURLCodec(registry);

const EXPRESSION : URLCodecEncodeOptions = { text: true, stamp: false };
const SIMPLE : URLCodecEncodeOptions = { ...EXPRESSION, codec: URL_SIMPLE_CODEC };

function encode(filters: ObjectLiteral, options: URLCodecEncodeOptions = EXPRESSION) : string {
    return decodeURIComponent(codec.encode(defineQuery({ filters }), options)!);
}

function leaves(input: IQuery | null) : unknown[] {
    return (input!.filters.value as IFilter[]).map((leaf) => [leaf.operator, leaf.field, leaf.value]);
}

describe('src/module.ts (text / coerce)', () => {
    describe('encode with text: true', () => {
        it('should refuse text an untyped decode would read differently by default', () => {
            expect(() => encode({ name: '007' }, { stamp: false }))
                .toThrow(AdapterError.featureUnsupported('filters:value:text'));
        });

        it.each(['007', 'null', '1e3', ' John '])('should write %j as quoted text', (value) => {
            expect(encode({ name: value })).toBe(`filter=eq(name,'${value}')`);
        });

        it('should keep the codec stamp', () => {
            expect(codec.encode(defineQuery({ filters: { name: '007' } }), { text: true }))
                .toBe(`codec=url-expression&filter=${encodeURIComponent('eq(name,\'007\')')}`);
        });

        it('should quote booleans, numbers and list elements, and keep null the null check', () => {
            expect(encode({
                a: true,
                b: 7,
                c: null,
                d: ['007', null],
            })).toBe('filter=and(eq(a,\'true\'),eq(b,\'7\'),eq(c,null),in(d,\'007\',null))');
        });

        it('should keep refusing what the wire cannot carry', () => {
            expect(() => encode({ a: NaN }))
                .toThrow(AdapterError.featureUnsupported('filters:value:number'));
            expect(() => encode({ a: { $eq: /x/ } }))
                .toThrow(AdapterError.featureUnsupported('filters:value:type'));
        });

        it('should cast a typed field as before and quote an untyped one', () => {
            const options = { ...EXPRESSION, schema: 'run' };

            expect(encode({ age: 7, code: '007' }, options))
                .toBe('filter=and(eq(age,\'7\'),eq(code,\'007\'))');
            expect(encode({ age: 7, code: '007' }, { ...options, codec: URL_SIMPLE_CODEC }))
                .toBe('filter[age]=7&filter[code]=007');
        });

        it('should write the simple dialect without scalar coercion', () => {
            expect(encode({
                a: '007',
                b: '1e3',
                c: ['007', 'true'],
            }, SIMPLE))
                .toBe('filter[a]=007&filter[b]=1e3&filter[c]=007,true');
        });

        it('should refuse text the simple dialect cannot carry', () => {
            expect(() => encode({ a: 'null' }, SIMPLE))
                .toThrow(AdapterError.featureUnsupported('filters:value:null-text'));
            expect(() => encode({ a: ' John ' }, SIMPLE))
                .toThrow(AdapterError.featureUnsupported('filters:value:whitespace'));
            // the emitted token is still verified against its operator.
            expect(() => encode({ a: '~007' }, SIMPLE))
                .toThrow(AdapterError.featureUnsupported('filters:value:a'));
        });

        it('should forward the option through encodeAsync', async () => {
            const encoded = await codec.encodeAsync(defineQuery({ filters: { name: '007' } }), EXPRESSION);

            expect(decodeURIComponent(encoded!)).toBe('filter=eq(name,\'007\')');
        });
    });

    describe('decode with coerce: false', () => {
        it('should coerce scalar-looking text by default', () => {
            expect(leaves(codec.decode('filter[name]=007'))).toEqual([['eq', 'name', 7]]);
        });

        it('should keep the text of simple bracket input', () => {
            expect(leaves(codec.decode('filter[a]=007&filter[b]=null', { coerce: false })))
                .toEqual([['eq', 'a', '007'], ['eq', 'b', null]]);
        });

        it('should keep the text of expression input', () => {
            expect(leaves(codec.decode('filter=and(eq(a,\'007\'),eq(b,null))', { coerce: false })))
                .toEqual([['eq', 'a', '007'], ['eq', 'b', null]]);
        });

        it('should cast a typed field as before and keep an untyped one as text', () => {
            expect(leaves(codec.decode('filter[age]=007&filter[code]=007', { schema: 'run', coerce: false })))
                .toEqual([['eq', 'age', 7], ['eq', 'code', '007']]);
        });

        it('should forward the option through decodeAsync', async () => {
            expect(leaves(await codec.decodeAsync('filter[name]=007', { coerce: false })))
                .toEqual([['eq', 'name', '007']]);
        });
    });

    describe('round trip', () => {
        it('should return the string operands of the expression dialect unchanged', () => {
            const query = defineQuery({
                filters: {
                    a: '007',
                    b: 'null',
                    c: '1e3',
                    d: ' John ',
                },
            });

            const decoded = codec.decode(codec.encode(query, { text: true })!, { coerce: false });

            expect(leaves(decoded)).toEqual(leaves(query));
        });

        it('should write text for coerce: false alone, with and without a schema', () => {
            expect(encode({ code: '007' }, { coerce: false, stamp: false })).toBe("filter=eq(code,'007')");
            expect(encode({ code: '007' }, {
                coerce: false,
                stamp: false,
                schema: 'run',
            })).toBe("filter=eq(code,'007')");
        });

        it('should return the string operands of the simple dialect unchanged', () => {
            const query = defineQuery({ filters: { a: '007', c: '1e3' } });

            const decoded = codec.decode(
                codec.encode(query, { text: true, codec: URL_SIMPLE_CODEC })!,
                { coerce: false },
            );

            expect(leaves(decoded)).toEqual(leaves(query));
        });
    });
});
