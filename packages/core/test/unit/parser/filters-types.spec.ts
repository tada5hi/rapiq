/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    Filter,
    FilterFieldOperator,
    IssueCollector,
    Parameter,
    ResolutionScope,
    SchemaRegistry,
    and,
    applyFiltersSchemaValidation,
    applyFiltersSchemaValidationAsync,
    defineSchema,
    elemMatch,
    eq,
    inArray,
    isParseError,
    ne,
    nin,
    not,
    notStartsWith,
    or,
    planCondition,
    startsWith,
} from '../../../src';
import type {
    FiltersValidationOptions,
    ICondition,
    IFilter,
    ObjectLiteral,
} from '../../../src';

const UUID = '3f2a5c1e-8b7d-4e2f-9a1b-0c3d5e7f9a2b';

type RegistryOptions = {
    throwOnFailure?: boolean,
    ownerThrowOnFailure?: boolean,
    validate?: (leaf: IFilter) => ICondition | undefined,
};

function buildRegistry(options: RegistryOptions = {}) {
    const registry = new SchemaRegistry();

    registry.add(defineSchema<ObjectLiteral>({
        name: 'user',
        schemaMapping: { owner: 'owner', members: 'owner' },
        relations: { allowed: ['owner', 'members'] },
        types: {
            age: 'integer',
            name: 'string',
            realmId: { type: 'string', format: 'uuid' },
            status: { type: 'string', enum: ['active', 'inactive'] },
            tags: 'json',
            createdAt: 'date',
            meta: 'json',
        },
        filters: {
            arrays: ['tags'],
            caseSensitive: ['status'],
            mapping: { years: 'age' },
            throwOnFailure: options.throwOnFailure,
            validate: options.validate,
        },
    }));
    registry.add(defineSchema<ObjectLiteral>({
        name: 'owner',
        types: { name: 'string', age: 'integer' },
        filters: { throwOnFailure: options.ownerThrowOnFailure },
    }));

    return registry;
}

type Run = (input: ICondition, scope: ResolutionScope<'filters', any>, options?: FiltersValidationOptions) =>
Promise<ICondition | undefined>;

const runs : [string, Run][] = [
    ['sync', async (input, scope, options) => applyFiltersSchemaValidation(input, scope.schema, undefined, { scope, ...options })],
    ['async', (input, scope, options) => applyFiltersSchemaValidationAsync(input, scope.schema, undefined, { scope, ...options })],
];

describe.each(runs)('src/parser/parameter/filters/validate.ts (types, %s)', (_, run) => {
    it('should cast values of typed fields and leave untyped ones', async () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

        expect(await run(and(eq('age', '007'), eq('owner.age', '12'), eq('other', '1')), scope))
            .toEqual(and(eq('age', 7), eq('owner.age', 12), eq('other', '1')));
    });

    it('should cast a date to a Date and a json operand with destr', async () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

        expect(await run(and(eq('createdAt', '2024-01-01'), eq('meta', '7'), eq('name', 7)), scope))
            .toEqual(and(eq('createdAt', new Date('2024-01-01T00:00:00.000Z')), eq('meta', 7), eq('name', '7')));
        expect(await run(and(eq('meta', '{"a":1}')), scope)).toEqual(and(inArray('meta', [])));
    });

    it('should name the declared type in a refusal', async () => {
        const scope = ResolutionScope.for(buildRegistry({ throwOnFailure: true }), Parameter.FILTERS, 'user');

        await expect(run(and(eq('status', 'other')), scope)).rejects.toMatchObject({ message: "The value of the key status does not match the type { type: 'string', enum: ['active', 'inactive'] }." });
        await expect(run(and(eq('age', 'abc')), scope)).rejects.toMatchObject({ message: 'The value of the key age does not match the type integer.' });
        await expect(run(and(startsWith('age', '1')), scope)).rejects.toMatchObject({ message: 'The filter operator startsWith is not supported for the key age of the type integer.' });
    });

    it('should fail a refused leaf closed and keep its sibling', async () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

        expect(await run(and(eq('age', 'abc'), eq('name', 'x')), scope)).toEqual(and(inArray('age', []), eq('name', 'x')));
        expect(await run(and(eq('age', 'abc')), scope)).toEqual(and(inArray('age', [])));
        expect(await run(or(eq('age', 'abc'), eq('name', 'x')), scope)).toEqual(or(inArray('age', []), eq('name', 'x')));
    });

    it('should fail a refused complement open: no row holds the value', async () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

        expect(await run(and(ne('age', 'abc'), eq('name', 'x')), scope)).toEqual(and(nin('age', []), eq('name', 'x')));
        expect(await run(and(nin('age', ['abc'])), scope)).toEqual(and(nin('age', [])));
        expect(await run(or(ne('age', 'abc'), eq('name', 'x')), scope)).toEqual(or(nin('age', []), eq('name', 'x')));
        expect(await run(and(notStartsWith('age', '1')), scope)).toEqual(and(nin('age', [])));
    });

    it('should answer both spellings of a refused negation alike', async () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

        // ne(age, 'abc') holds for every row, and so does not(and(eq(age, 'abc'), ...)):
        // its conjunction holds for no row
        expect(await run(and(ne('age', 'abc')), scope)).toEqual(and(nin('age', [])));
        expect(await run(and(not(and(eq('age', 'abc'), eq('name', 'x')))), scope))
            .toEqual(and(not(and(inArray('age', []), eq('name', 'x')))));

        expect(planCondition(nin('age', []))).toEqual({ kind: 'constant', verdict: true });
        expect(planCondition(inArray('age', []))).toEqual({ kind: 'constant', verdict: false });
    });

    it('should drop only the refused elements of a membership list', async () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

        expect(await run(and(inArray('age', ['7', 'abc', null])), scope)).toEqual(and(inArray('age', [7, null])));
        expect(await run(and(nin('age', ['7', 'abc'])), scope)).toEqual(and(nin('age', [7])));
        expect(await run(and(inArray('age', ['abc', 'x'])), scope)).toEqual(and(inArray('age', [])));
    });

    it('should refuse an operator the type does not support', async () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

        expect(await run(and(new Filter(FilterFieldOperator.STARTS_WITH, 'age', '1'), eq('name', 'x')), scope))
            .toEqual(and(inArray('age', []), eq('name', 'x')));
        expect(await run(and(new Filter(FilterFieldOperator.STARTS_WITH, 'realmId', '3F2A')), scope))
            .toEqual(and(new Filter(FilterFieldOperator.STARTS_WITH, 'realmId', '3F2A')));

        const collector = new IssueCollector();
        const strict = ResolutionScope.for(buildRegistry({ throwOnFailure: true }), Parameter.FILTERS, 'user');

        expect(await run(and(elemMatch('realmId', eq('a', 1))), strict, { issueCollector: collector })).toBeUndefined();
        expect(collector.issues[0]).toMatchObject({ code: ErrorCode.FILTER_OPERATOR_TYPE_INVALID, path: ['realmId'] });
    });

    it('should record or throw a refusal under throwOnFailure', async () => {
        const scope = ResolutionScope.for(buildRegistry({ throwOnFailure: true }), Parameter.FILTERS, 'user');
        const collector = new IssueCollector();

        expect(await run(and(eq('age', 'abc'), eq('name', 'x')), scope, { issueCollector: collector }))
            .toEqual(and(eq('name', 'x')));
        expect(collector.issues).toHaveLength(1);
        expect(collector.issues[0]).toMatchObject({ code: ErrorCode.FILTER_VALUE_TYPE_INVALID, path: ['age'] });

        // the root throws: a related leaf's refusal throws too, whatever the owner's policy.
        await expect(run(and(eq('owner.age', 'abc')), scope)).rejects.toMatchObject({ code: ErrorCode.FILTER_VALUE_TYPE_INVALID });

        let thrown : unknown;

        try {
            await run(and(eq('owner.age', 'abc')), scope);
        } catch (error) {
            thrown = error;
        }

        expect(isParseError(thrown)).toBe(true);
        expect(thrown).toMatchObject({ code: ErrorCode.FILTER_VALUE_TYPE_INVALID });
        expect((thrown as { issues: unknown[] }).issues[0]).toMatchObject({
            code: ErrorCode.FILTER_VALUE_TYPE_INVALID,
            path: ['owner', 'age'],
        });
    });

    it('should throw when either the owner or the root throws (strictest wins)', async () => {
        const ownerThrows = ResolutionScope.for(buildRegistry({ ownerThrowOnFailure: true }), Parameter.FILTERS, 'user');
        const neither = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');
        const collector = new IssueCollector();

        await expect(run(and(eq('owner.age', 'abc')), ownerThrows)).rejects.toMatchObject({ code: ErrorCode.FILTER_VALUE_TYPE_INVALID });
        expect(await run(and(eq('owner.age', 'abc'), eq('name', 'x')), neither, { issueCollector: collector }))
            .toEqual(and(inArray('owner.age', []), eq('name', 'x')));
        expect(collector.issues).toHaveLength(0);
        await expect(run(and(eq('owner.age', 'abc')), neither, { throwOnFailure: true })).rejects.toMatchObject({ code: ErrorCode.FILTER_VALUE_TYPE_INVALID });
    });

    it('should cast a leaf reached through an alias under its canonical name', async () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');
        const resolved = scope.resolveKey('years');

        expect(resolved).toMatchObject({ success: true, name: 'age' });

        const { name } = resolved as { name: string };

        expect(await run(and(eq(name, '7')), scope)).toEqual(and(eq('age', 7)));
        expect(await run(and(eq(name, 'abc')), scope)).toEqual(and(inArray('age', [])));
    });

    it('should cast inside an elemMatch bound to a typed related schema', async () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

        expect(await run(and(elemMatch('members', eq('age', '7'))), scope))
            .toEqual(and(elemMatch('members', eq('age', 7))));
        expect(await run(and(elemMatch('members', eq('age', 'abc'))), scope)).toEqual(and(elemMatch('members', inArray('age', []))));
        expect(await run(and(elemMatch('members', and(eq('age', 'abc'), eq('name', 1)))), scope))
            .toEqual(and(elemMatch('members', and(inArray('age', []), eq('name', '1')))));
    });

    it('should hand the cast value to the validate hook', async () => {
        const seen : unknown[] = [];
        const scope = ResolutionScope.for(buildRegistry({
            validate: (leaf) => {
                seen.push(leaf.value);

                return leaf;
            },
        }), Parameter.FILTERS, 'user');

        await run(and(eq('age', '007')), scope);

        expect(seen).toEqual([7]);
    });

    it('should not hand a leaf that failed closed to the validate hook', async () => {
        const seen : unknown[] = [];
        const scope = ResolutionScope.for(buildRegistry({
            validate: (leaf) => {
                seen.push(leaf.field);

                // a hook allowing only equality would refuse the synthesized in(field, [])
                return leaf.operator === FilterFieldOperator.EQUAL ? leaf : undefined;
            },
        }), Parameter.FILTERS, 'user');

        expect(await run(and(eq('age', 'abc'), eq('name', 'x')), scope)).toEqual(and(inArray('age', []), eq('name', 'x')));
        expect(seen).toEqual(['name']);
    });

    it('should hand the kept elements of a membership list to the validate hook', async () => {
        const seen : unknown[] = [];
        const scope = ResolutionScope.for(buildRegistry({
            validate: (leaf) => {
                seen.push(leaf.value);

                return leaf;
            },
        }), Parameter.FILTERS, 'user');

        expect(await run(and(inArray('age', ['7', 'abc'])), scope)).toEqual(and(inArray('age', [7])));
        expect(seen).toEqual([[7]]);
    });

    it('should never refuse or cast a null check', async () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');
        const nullable = and(or(eq('realmId', UUID), eq('realmId', null)));
        const listed = and(inArray('realmId', [UUID.toUpperCase(), null]));

        expect(await run(nullable, scope)).toEqual(nullable);
        expect(await run(listed, scope)).toEqual(and(inArray('realmId', [UUID, null])));
    });

    it('should honor caseSensitive for an enum', async () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

        expect(await run(and(eq('status', 'ACTIVE')), scope)).toEqual(and(inArray('status', [])));
        expect(await run(and(eq('status', 'active')), scope)).toEqual(and(eq('status', 'active')));
    });

    it('should leave the interior of an array column untyped', async () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');
        const input = and(elemMatch('tags', eq('age', 'abc')));

        expect(await run(input, scope)).toEqual(input);
    });

    it('should see no types through an unbound root', async () => {
        const unbound = ResolutionScope.for(buildRegistry(), Parameter.FILTERS);
        const input = and(eq('owner.name', 7), eq('age', 'abc'));

        expect(unbound.fieldType('owner.name')).toBeUndefined();
        expect(await run(input, unbound)).toEqual(input);
    });

    it('should cast without a scope through the schema itself', async () => {
        const schema = defineSchema<ObjectLiteral>({ types: { age: 'integer' } });

        expect(applyFiltersSchemaValidation(and(eq('age', '7')), schema.filters)).toEqual(and(eq('age', 7)));
        expect(await applyFiltersSchemaValidationAsync(and(eq('age', 'x')), schema.filters)).toEqual(and(inArray('age', [])));
    });

    it('should leave an elemMatch interior untyped without a scope', async () => {
        const schema = defineSchema<ObjectLiteral>({ types: { age: 'integer', tags: 'json' } });
        const input = and(elemMatch('tags', eq('age', 'abc')));

        expect(applyFiltersSchemaValidation(input, schema.filters)).toEqual(input);
        expect(await applyFiltersSchemaValidationAsync(input, schema.filters)).toEqual(input);
        expect(applyFiltersSchemaValidation(and(eq('age', '7')), schema.filters)).toEqual(and(eq('age', 7)));
    });

    it('should keep the fast path for an empty types map', async () => {
        const schema = defineSchema<ObjectLiteral>({ types: {} });
        const input = and(eq('age', 'x'));

        expect(schema.filters.types).toBeUndefined();
        expect(applyFiltersSchemaValidation(input, schema.filters)).toBe(input);
    });
});

describe('src/schema/resolver (fieldType)', () => {
    it('should look a type up through the owning schema', () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

        expect(scope.fieldType('age')).toEqual({ type: 'integer' });
        expect(scope.fieldType('owner.name')).toEqual({ type: 'string' });
        expect(scope.fieldType('realmId')).toEqual({ type: 'string', format: 'uuid' });
        expect(scope.fieldType('owner.id')).toBeUndefined();
        expect(scope.fieldType('other')).toBeUndefined();
        expect(ResolutionScope.for(buildRegistry(), Parameter.SORTS, 'user').fieldType('age')).toBeUndefined();
    });
});

describe('src/schema/resolver (types of a parse without a schema)', () => {
    const types = {
        active: 'boolean',
        'attributes.*': 'integer',
        'attributes.team': 'string',
    } as const;

    it('should look a type up by the full key: exact, then the longest wildcard', () => {
        const scope = ResolutionScope.for(new SchemaRegistry(), Parameter.FILTERS, undefined, { types });

        expect(scope.fieldType('active')).toEqual({ type: 'boolean' });
        expect(scope.fieldType('attributes.team')).toEqual({ type: 'string' });
        expect(scope.fieldType('attributes.size')).toEqual({ type: 'integer' });
        expect(scope.fieldType('other')).toBeUndefined();

        const resolved = scope.resolveKey('attributes.size');

        expect(resolved.success && resolved.scope.fieldType(resolved.name)).toEqual({ type: 'integer' });
    });

    it('should accept the normalized types of a schema', () => {
        const schema = defineSchema<ObjectLiteral>({ name: 'user', types });
        const scope = ResolutionScope.for(new SchemaRegistry(), Parameter.FILTERS, undefined, { types: schema.types });

        expect(scope.fieldType('active')).toEqual({ type: 'boolean' });
    });

    it('should refuse types next to a schema, and a malformed type', () => {
        expect(() => ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user', { types }))
            .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_OPTIONS_CONFLICT }));
        expect(() => ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'unregistered', { types }))
            .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_OPTIONS_CONFLICT }));
        expect(() => ResolutionScope.for(new SchemaRegistry(), Parameter.FILTERS, undefined, { types: { age: 'int' as 'integer' } }))
            .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_FIELD_TYPE_INVALID }));
    });
});
