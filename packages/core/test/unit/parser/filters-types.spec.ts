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
    or,
} from '../../../src';
import type {
    FiltersValidationOptions,
    ICondition,
    IFilter,
    ObjectLiteral,
} from '../../../src';

const UUID = '3f2a5c1e-8b7d-4e2f-9a1b-0c3d5e7f9a2b';

function buildRegistry(options: { throwOnFailure?: boolean, validate?: (leaf: IFilter) => ICondition | undefined } = {}) {
    const registry = new SchemaRegistry();

    registry.add(defineSchema<ObjectLiteral>({
        name: 'user',
        schemaMapping: { owner: 'owner' },
        relations: { allowed: ['owner'] },
        types: {
            age: 'integer',
            name: 'string',
            realmId: 'uuid',
            status: { enum: ['active', 'inactive'] },
            tags: 'json',
        },
        filters: {
            arrays: ['tags'],
            caseSensitive: ['status'],
            throwOnFailure: options.throwOnFailure,
            validate: options.validate,
        },
    }));
    registry.add(defineSchema<ObjectLiteral>({
        name: 'owner',
        types: { name: 'string', age: 'integer' },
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

    it('should drop a refused leaf and keep its sibling', async () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

        expect(await run(and(eq('age', 'abc'), eq('name', 'x')), scope)).toEqual(and(eq('name', 'x')));
        expect(await run(and(eq('age', 'abc')), scope)).toBeUndefined();
    });

    it('should refuse an operator the type does not support', async () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

        expect(await run(and(new Filter(FilterFieldOperator.STARTS_WITH, 'age', '1'), eq('name', 'x')), scope))
            .toEqual(and(eq('name', 'x')));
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

        // the owner schema declaring the type drops; the parse's policy overrides it.
        expect(await run(and(eq('owner.age', 'abc')), scope)).toBeUndefined();

        let thrown : unknown;

        try {
            await run(and(eq('owner.age', 'abc')), scope, { throwOnFailure: true });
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

    it('should never refuse or cast a null check', async () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');
        const nullable = and(or(eq('realmId', UUID), eq('realmId', null)));
        const listed = and(inArray('realmId', [UUID.toUpperCase(), null]));

        expect(await run(nullable, scope)).toEqual(nullable);
        expect(await run(listed, scope)).toEqual(and(inArray('realmId', [UUID, null])));
    });

    it('should honor caseSensitive for an enum', async () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

        expect(await run(and(eq('status', 'ACTIVE')), scope)).toBeUndefined();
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
        expect(await applyFiltersSchemaValidationAsync(and(eq('age', 'x')), schema.filters)).toBeUndefined();
    });
});

describe('src/schema/resolver (fieldType)', () => {
    it('should look a type up through the owning schema', () => {
        const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

        expect(scope.fieldType('age')).toBe('integer');
        expect(scope.fieldType('owner.name')).toBe('string');
        expect(scope.fieldType('owner.id')).toBeUndefined();
        expect(scope.fieldType('other')).toBeUndefined();
        expect(ResolutionScope.for(buildRegistry(), Parameter.SORTS, 'user').fieldType('age')).toBeUndefined();
    });
});
