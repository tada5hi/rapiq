/*
 * Copyright (c) 2021-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { FiltersParseOptions } from '@rapiq/core';
import {
    ErrorCode,
    Filter,
    FilterCompoundOperator,
    FilterFieldOperator,
    Filters,
    FiltersParseError,
    ParseError,
    Relation,
    Relations,
    defineFiltersSchema,
} from '@rapiq/core';
import { SimpleFiltersParser } from '../../../src';
import { registry } from '../../data/schema';
import { expectRejected } from '../../data';

describe('src/filter/index.ts', () => {
    let parser : SimpleFiltersParser;

    const parseFlat = (input: unknown, options: FiltersParseOptions = {}) => {
        const output = parser.parse(input, options);

        if (output.value.length === 1) {
            return output.value[0];
        }

        return output;
    };

    beforeAll(() => {
        parser = new SimpleFiltersParser(registry);
    });

    it('should parse with allowed', async () => {
        // filter id
        const output = parseFlat({ id: 1 }, { schema: defineFiltersSchema({ allowed: ['id'] }) });

        expect(output).toEqual(new Filter(FilterFieldOperator.EQUAL, 'id', 1));
    });

    it('should parse with allowed (underscore key)', async () => {
        // filter with underscore key
        const output = parseFlat({ display_name: 'admin' }, { schema: defineFiltersSchema({ allowed: ['display_name'] }) });

        expect(output).toEqual(new Filter(FilterFieldOperator.EQUAL, 'display_name', 'admin'));
    });

    it('should parse with allowed (empty)', async () => {
        // filter none
        const output = parseFlat({ id: 1 }, { schema: defineFiltersSchema({ allowed: [] }) });

        expect(output).toEqual(
            new Filters(
                FilterCompoundOperator.AND,
                [],
            ),
        );
    });

    it('should parse with allowed (undefined)', async () => {
        // filter
        const output = parseFlat({ id: 1 }, { schema: defineFiltersSchema({ allowed: undefined }) });

        expect(output).toEqual(
            new Filter(FilterFieldOperator.EQUAL, 'id', 1),
        );
    });

    it('should parse with allowed & mapping', async () => {
        // filter with mapping
        const output = parseFlat({ aliasId: 1 }, {
            schema: defineFiltersSchema({
                mapping: { aliasId: 'id' },
                allowed: ['id'],
            }),
        });

        expect(output).toEqual(

            new Filter(FilterFieldOperator.EQUAL, 'id', 1),
        );
    });

    it('should apply the schema validator to parsed filters', () => {
        const output = parseFlat({ name: 'admin', age: 18 }, {
            schema: defineFiltersSchema({
                validate: (filter) => filter.field === 'name' ?
                    new Filter(filter.operator, filter.field, String(filter.value).toUpperCase()) :
                    undefined,
            }),
        });

        expect(output).toEqual(
            new Filter(FilterFieldOperator.EQUAL, 'name', 'ADMIN'),
        );
    });

    it('should await an asynchronous schema validator through parseAsync', async () => {
        const output = await parser.parseAsync({ name: 'admin', age: 18 }, {
            schema: defineFiltersSchema({
                validate: async (filter) => filter.field === 'name' ?
                    new Filter(filter.operator, filter.field, String(filter.value).toUpperCase()) :
                    undefined,
            }),
        });

        expect(output).toEqual(new Filters(FilterCompoundOperator.AND, [
            new Filter(FilterFieldOperator.EQUAL, 'name', 'ADMIN'),
        ]));
    });

    it('should let the schema validator replace a leaf with a compound condition', () => {
        const output = parseFlat({ realm_id: 'a', age: 18 }, {
            schema: defineFiltersSchema({
                validate: (filter) => (filter.field === 'realm_id' ?
                    new Filters(FilterCompoundOperator.AND, [
                        filter,
                        new Filter(FilterFieldOperator.IN, 'realm_id', ['a', 'b']),
                    ]) :
                    filter),
            }),
        });

        expect(output).toEqual(new Filters(FilterCompoundOperator.AND, [
            new Filters(FilterCompoundOperator.AND, [
                new Filter(FilterFieldOperator.EQUAL, 'realm_id', 'a'),
                new Filter(FilterFieldOperator.IN, 'realm_id', ['a', 'b']),
            ]),
            new Filter(FilterFieldOperator.EQUAL, 'age', 18),
        ]));
    });

    it('should await a compound-returning validator through parseAsync', async () => {
        const output = await parser.parseAsync({ realm_id: 'a' }, {
            schema: defineFiltersSchema({
                validate: async (filter) => new Filters(FilterCompoundOperator.OR, [
                    filter,
                    new Filter(FilterFieldOperator.EQUAL, 'realm_id', null),
                ]),
            }),
        });

        expect(output).toEqual(new Filters(FilterCompoundOperator.AND, [
            new Filters(FilterCompoundOperator.OR, [
                new Filter(FilterFieldOperator.EQUAL, 'realm_id', 'a'),
                new Filter(FilterFieldOperator.EQUAL, 'realm_id', null),
            ]),
        ]));
    });

    it('should apply schema defaults when validation rejects every filter', () => {
        const output = parseFlat({ name: 'admin' }, {
            schema: defineFiltersSchema({
                default: new Filter(FilterFieldOperator.EQUAL, 'status', 'active'),
                validate: () => undefined,
            }),
        });

        expect(output).toEqual(
            new Filter(FilterFieldOperator.EQUAL, 'status', 'active'),
        );
    });

    it('should keep the full path of a dotted mapping target', async () => {
        // the alias expands to a relation path — the leaf validates
        // against the related (realm) schema and keeps its full path.
        const output = parseFlat({ realmName: 'master' }, {
            schema: defineFiltersSchema({
                mapping: { realmName: 'realm.name' },
                allowed: ['id', 'realm.name'],
            }),
        });

        expect(output).toEqual(
            new Filter(FilterFieldOperator.EQUAL, 'realm.name', 'master'),
        );
    });

    it('should hoist keys grouped under the schema name', async () => {
        const output = parseFlat({ 'user.name': 'admin' }, { schema: 'user' });

        expect(output).toEqual(new Filter(FilterFieldOperator.EQUAL, 'name', 'admin'));
    });

    it('should parse nested objects as dotted field paths', () => {
        const output = parseFlat({ realm: { name: 'master' } });

        expect(output).toEqual(
            new Filter(FilterFieldOperator.EQUAL, 'realm.name', 'master'),
        );
    });

    it('should reject input nested beyond the shared traversal depth', () => {
        let nested : Record<string, any> = { name: 'admin' };

        for (let i = 0; i < 40; i++) {
            nested = { child: nested };
        }

        expect(() => parser.parse(nested)).toThrow(ParseError);

        // a single dotted key expands to the same depth — same cap.
        const key = Array.from({ length: 40 }, () => 'child').join('.');

        expect(() => parser.parse({ [key]: 'x' })).toThrow(ParseError);
    });

    it('should merge dotted keys and nested objects sharing a prefix', () => {
        const expected = new Filters(FilterCompoundOperator.AND, [
            new Filter(FilterFieldOperator.EQUAL, 'realm.id', 1),
            new Filter(FilterFieldOperator.EQUAL, 'realm.name', 'master'),
        ]);

        expect(parser.parse({ 'realm.id': 1, realm: { name: 'master' } }))
            .toEqual(expected);
        // ... independent of key order
        expect(parser.parse({ realm: { name: 'master' }, 'realm.id': 1 }))
            .toEqual(new Filters(FilterCompoundOperator.AND, [
                new Filter(FilterFieldOperator.EQUAL, 'realm.name', 'master'),
                new Filter(FilterFieldOperator.EQUAL, 'realm.id', 1),
            ]));
    });

    it('should not parse with non matching name', async () => {
        // filter wrong allowed
        const output = parseFlat({ id: 1 }, { schema: defineFiltersSchema({ allowed: ['name'] }) });

        expect(output).toEqual(
            new Filters(
                FilterCompoundOperator.AND,
                [],
            ),
        );
    });

    it('should not parse with invalid name', async () => {
        const output = parseFlat({ 'id!': 1 }, { schema: defineFiltersSchema({ allowed: undefined }) });

        expect(output).toEqual(
            new Filters(
                FilterCompoundOperator.AND,
                [],
            ),
        );
    });

    it('should parse invalid name if permitted by allowed', async () => {
        const output = parseFlat({ 'id!': 1 }, { schema: defineFiltersSchema({ allowed: ['id!'] }) });

        expect(output).toEqual(
            new Filter(FilterFieldOperator.EQUAL, 'id!', 1),
        );
    });

    it('should not parse empty input', async () => {
        const output = parseFlat({ name: '' }, { schema: defineFiltersSchema({ allowed: ['name'] }) });

        expect(output).toEqual(
            new Filters(
                FilterCompoundOperator.AND,
                [],
            ),
        );
    });

    it('should parse null input', async () => {
        let output = parseFlat({ name: null });

        expect(output).toEqual(
            new Filter(FilterFieldOperator.EQUAL, 'name', null),
        );

        output = parseFlat({ name: 'null' });
        expect(output).toEqual(
            new Filter(FilterFieldOperator.EQUAL, 'name', null),
        );
    });

    it('should not parse empty object', async () => {
        const output = parseFlat({});

        expect(output).toEqual(
            new Filters(
                FilterCompoundOperator.AND,
                [],
            ),
        );
    });

    it('should parse with default', async () => {
        let output = parseFlat({ id: 1 }, {
            schema: defineFiltersSchema({
                default: new Filter(FilterFieldOperator.EQUAL, 'name', 'admin'),
                allowed: [],
            }),
        });

        expect(output).toEqual(
            new Filter(FilterFieldOperator.EQUAL, 'name', 'admin'),
        );

        output = parseFlat({ name: 'tada5hi' }, { schema: defineFiltersSchema({ default: new Filter(FilterFieldOperator.EQUAL, 'name', 'admin') }) });
        expect(output).toEqual(
            new Filter(FilterFieldOperator.EQUAL, 'name', 'tada5hi'),
        );
    });

    it('should parse with default path', async () => {
        const schema = defineFiltersSchema({
            allowed: ['id', 'display_name'],
            name: 'user',
        });

        let output = parseFlat({ id: 1 }, { schema });

        expect(output).toEqual(
            new Filter(FilterFieldOperator.EQUAL, 'id', 1),
        );

        output = parseFlat({ display_name: 'admin' }, { schema });

        expect(output).toEqual(
            new Filter(FilterFieldOperator.EQUAL, 'display_name', 'admin'),
        );
    });

    it('should parse with different number input', async () => {
        const schema = defineFiltersSchema({ allowed: ['id'] });

        // equal operator
        let output = parseFlat({ id: '1' }, { schema });

        expect(output).toEqual(
            new Filter(FilterFieldOperator.EQUAL, 'id', 1),
        );

        // negation with equal operator
        output = parseFlat({ id: '!1' }, { schema });
        expect(output).toEqual(
            new Filter(FilterFieldOperator.NOT_EQUAL, 'id', 1),
        );

        // in operator
        output = parseFlat({ id: 'null,0,1,2,3' }, { schema });
        expect(output).toEqual(
            new Filter(FilterFieldOperator.IN, 'id', [null, 0, 1, 2, 3]),
        );

        // negation with in operator
        output = parseFlat({ id: '!1,2,3' }, { schema });
        expect(output).toEqual(
            new Filter(FilterFieldOperator.NOT_IN, 'id', [1, 2, 3]),
        );

        // less than operator
        output = parseFlat({ id: '<10' }, { schema });
        expect(output).toEqual(
            new Filter(FilterFieldOperator.LESS_THAN, 'id', 10),
        );

        // less than equal operator
        output = parseFlat({ id: '<=10' }, { schema });
        expect(output).toEqual(
            new Filter(FilterFieldOperator.LESS_THAN_EQUAL, 'id', 10),
        );

        // more than operator
        output = parseFlat({ id: '>10' }, { schema });
        expect(output).toEqual(
            new Filter(FilterFieldOperator.GREATER_THAN, 'id', 10),
        );

        // more than equal operator
        output = parseFlat({ id: '>=10' }, { schema });
        expect(output).toEqual(
            new Filter(FilterFieldOperator.GREATER_THAN_EQUAL, 'id', 10),
        );
    });

    it('should parse boolean input', async () => {
        const schema = defineFiltersSchema({ allowed: ['active'] });

        // genuine boolean (parseTyped advertises it for boolean record fields)
        let output = parseFlat({ active: true }, { schema });

        expect(output).toEqual(
            new Filter(FilterFieldOperator.EQUAL, 'active', true),
        );

        output = parseFlat({ active: false }, { schema });
        expect(output).toEqual(
            new Filter(FilterFieldOperator.EQUAL, 'active', false),
        );

        // boolean array (false survives the falsy-value filter)
        output = parseFlat({ active: [true, false] }, { schema });
        expect(output).toEqual(
            new Filter(FilterFieldOperator.IN, 'active', [true, false]),
        );
    });

    it('should parse different string match inputs', async () => {
        const schema = defineFiltersSchema({ allowed: ['name'] });

        // startsWith
        let output = parseFlat({ name: 'name~' }, { schema });

        expect(output).toEqual(
            new Filter(
                FilterFieldOperator.STARTS_WITH,
                'name',
                'name',
            ),
        );

        // endsWith
        output = parseFlat({ name: '~name' }, { schema });
        expect(output).toEqual(
            new Filter(
                FilterFieldOperator.ENDS_WITH,
                'name',
                'name',
            ),
        );

        // contains
        output = parseFlat({ name: '~name~' }, { schema });
        expect(output).toEqual(
            new Filter(
                FilterFieldOperator.CONTAINS,
                'name',
                'name',
            ),
        );

        // not endsWith
        output = parseFlat({ name: '!~name' }, { schema });
        expect(output).toEqual(
            new Filter(
                FilterFieldOperator.NOT_ENDS_WITH,
                'name',
                'name',
            ),
        );

        // not startsWith
        output = parseFlat({ name: '!name~' }, { schema });
        expect(output).toEqual(
            new Filter(
                FilterFieldOperator.NOT_STARTS_WITH,
                'name',
                'name',
            ),
        );

        // not contains
        output = parseFlat({ name: '!~name~' }, { schema });
        expect(output).toEqual(
            new Filter(
                FilterFieldOperator.NOT_CONTAINS,
                'name',
                'name',
            ),
        );
    });

    it('should parse with includes', async () => {
        // simple
        let output = parseFlat({ id: 1, 'realm.id': 2 }, {
            schema: 'user',
            relations: new Relations([
                new Relation('realm'),
            ]),
            throwOnFailure: true,
        });

        expect(output).toEqual(
            new Filters(
                FilterCompoundOperator.AND,
                [
                    new Filter(FilterFieldOperator.EQUAL, 'id', 1),
                    new Filter(FilterFieldOperator.EQUAL, 'realm.id', 2),
                ],
            ),
        );

        // with include & query alias
        output = parseFlat({ id: 1, 'realm.id': 3 }, { schema: 'user' });
        expect(output).toEqual(
            new Filters(
                FilterCompoundOperator.AND,
                [
                    new Filter(FilterFieldOperator.EQUAL, 'id', 1),
                    new Filter(FilterFieldOperator.EQUAL, 'realm.id', 3),
                ],
            ),
        );

        // deep nested include: the IR keeps the full dotted path;
        // column aliasing is the adapters' concern (buildRelationAlias)
        output = parseFlat({ id: 1, 'items.realm.id': 4 }, { schema: 'user' });
        expect(output).toEqual(
            new Filters(
                FilterCompoundOperator.AND,
                [
                    new Filter(FilterFieldOperator.EQUAL, 'id', 1),
                    new Filter(FilterFieldOperator.EQUAL, 'items.realm.id', 4),
                ],
            ),
        );
    });

    it('should throw on invalid input shape', async () => {
        const schema = defineFiltersSchema({ throwOnFailure: true });

        const error = FiltersParseError.inputInvalid();

        expectRejected(() => parseFlat('foo', { schema }), error);
    });

    it('should throw on invalid key', async () => {
        const schema = defineFiltersSchema({ throwOnFailure: true });

        const error = FiltersParseError.keyInvalid('1foo');

        expectRejected(() => parseFlat({ '1foo': 1 }, { schema }), error);
    });

    it('should drop a key with an empty segment or an escaped dot instead of rewriting it', async () => {
        const output = parser.parse({
            '.id': 1,
            'realm..name': 'x',
            'realm.': 'x',
            'realm\\.x': 1,
            name: 'a',
        });

        expect(output.value.map((leaf) => (leaf as unknown as { field: string }).field)).toEqual(['name']);

        expectRejected(
            () => parseFlat({ 'realm..name': 'x' }, { throwOnFailure: true }),
            { code: ErrorCode.KEY_INVALID },
        );
    });

    it('should keep a backslash alias without a dot and refuse an alias it cannot split', async () => {
        const schema = defineFiltersSchema({
            allowed: ['name'],
            mapping: { 'display\\name': 'name', 'realm..name': 'name' },
        });

        expect(parseFlat({ 'display\\name': 'a', 'realm..name': 'b' }, { schema }))
            .toEqual(new Filter(FilterFieldOperator.EQUAL, 'name', 'a'));

        expectRejected(
            () => parseFlat({ 'realm..name': 'b' }, { schema, throwOnFailure: true }),
            { code: ErrorCode.KEY_INVALID },
        );
    });

    it('should throw on non allowed relation', async () => {
        const schema = defineFiltersSchema({
            throwOnFailure: true,
            allowed: ['user.foo'],
        });

        const error = FiltersParseError.keyPathNotPermitted('bar');

        expectRejected(() => parseFlat({ 'bar.bar': 1 }, {
            schema,
            relations: new Relations([
                new Relation('user'),
            ]),
        }), error);
    });

    it('should throw on non allowed key which is not covered by a relation', async () => {
        const error = FiltersParseError.keyNotPermitted('bar');

        expectRejected(() => parseFlat({ 'realm.bar': 1 }, {
            schema: 'user',
            relations: new Relations([
                new Relation('realm'),
            ]),
            throwOnFailure: true,
        }), error);
    });

    it('should throw on non allowed key', async () => {
        const schema = defineFiltersSchema({
            throwOnFailure: true,
            allowed: ['foo'],
        });

        const error = FiltersParseError.keyNotPermitted('bar');

        expectRejected(() => parseFlat({ bar: 1 }, { schema }), error);
    });
});
