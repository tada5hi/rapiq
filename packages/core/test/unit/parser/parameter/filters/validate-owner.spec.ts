/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    Filter,
    FilterCompoundOperator,
    FilterFieldOperator,
    Filters,
    ITSELF,
    IssueCollector,
    Parameter,
    ResolutionScope,
    SchemaError,
    SchemaRegistry,
    and,
    applyFiltersSchemaValidation,
    applyFiltersSchemaValidationAsync,
    defineSchema,
    elemMatch,
    eq,
    isParseError,
    or,
    preserve,
    pruneFiltersByRelations,
} from '../../../../../src';
import type { ICondition, IFilter } from '../../../../../src';

/**
 * user -> realm (schemaMapping), realm -> owner (user); user declares the
 * JSON array column `tags` and the key-value relation `attributes`. Every
 * schema's hook records what it saw and rejects its own `secret`.
 */
function setup() {
    const seen : string[] = [];
    const hook = (schema: string) => (leaf: IFilter) => {
        seen.push(`${schema}:${leaf.field}`);

        return leaf.field === 'secret' || leaf.field === 'tags.secret' ? undefined : leaf;
    };

    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        schemaMapping: { realm: 'realm' },
        relations: { allowed: ['realm', 'attributes'], keyValue: ['attributes'] },
        filters: { arrays: ['tags'], validate: hook('user') },
    }));
    registry.add(defineSchema({
        name: 'realm',
        schemaMapping: { owner: 'user' },
        filters: { validate: hook('realm') },
    }));

    const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');

    const run = (input: ICondition) => applyFiltersSchemaValidation(input, scope.schema, undefined, { scope });
    const runAsync = (input: ICondition) => applyFiltersSchemaValidationAsync(input, scope.schema, undefined, { scope });

    return {
        seen,
        registry,
        scope,
        run,
        runAsync,
    };
}

describe('src/parser/parameter/filters/validate.ts (owner dispatch)', () => {
    it('should judge a dotted leaf by the hook of the schema that owns it', async () => {
        const {
            seen,
            run,
            runAsync,
        } = setup();

        expect(run(and(eq('realm.secret', 'x')))).toBeUndefined();
        expect(await runAsync(and(eq('realm.secret', 'x')))).toBeUndefined();
        expect(seen).toEqual(['realm:secret', 'realm:secret']);
    });

    it('should judge a multi-hop leaf by the hook of the last hop', () => {
        const { seen, run } = setup();

        expect(run(and(eq('realm.owner.secret', 'x')))).toBeUndefined();
        expect(run(and(eq('realm.owner.name', 'x')))).toEqual(and(eq('realm.owner.name', 'x')));
        expect(seen).toEqual(['user:secret', 'user:name']);
    });

    it('should judge an elemMatch interior leaf by the related schema hook', async () => {
        const {
            seen,
            run,
            runAsync,
        } = setup();

        expect(run(and(elemMatch('realm', eq('secret', 'x'))))).toBeUndefined();
        expect(await runAsync(and(elemMatch('realm', eq('secret', 'x'))))).toBeUndefined();
        // the interior was rejected first: the elemMatch leaf never reached a hook.
        expect(seen).toEqual(['realm:secret', 'realm:secret']);
    });

    it('should judge the elemMatch leaf itself by the hook owning its target', () => {
        const { seen, run } = setup();

        const input = and(elemMatch('realm', eq('name', 'x')));

        expect(run(input)).toBe(input);
        expect(seen).toEqual(['realm:name', 'user:realm']);
    });

    it('should judge the element ITSELF of a relation interior by the related schema', () => {
        const { seen, run } = setup();

        run(and(elemMatch('realm', eq(ITSELF, 'x'))));

        expect(seen).toEqual([`realm:${ITSELF}`, 'user:realm']);
    });

    it('should re-prefix a replacement to the position of the leaf', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({ name: 'user', schemaMapping: { realm: 'realm' } }));
        registry.add(defineSchema({
            name: 'realm',
            filters: { validate: (leaf) => and(leaf, eq('tenant', 't1')) },
        }));

        const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');

        const output = applyFiltersSchemaValidation(
            and(eq('realm.secret', 'x'), elemMatch('realm', eq('name', 'y'))),
            scope.schema,
            undefined,
            { scope },
        );

        expect(output).toEqual(and(
            and(eq('realm.secret', 'x'), eq('realm.tenant', 't1')),
            elemMatch('realm', and(eq('name', 'y'), eq('tenant', 't1'))),
        ));
    });

    it('should keep the original leaf object when the owner hook accepts it', () => {
        const { run } = setup();

        const leaf = eq('realm.name', 'x');
        const output = run(and(leaf)) as Filters;

        expect(output.value[0]).toBe(leaf);
    });

    it('should judge an array column element under the column-prefixed path', () => {
        const { seen, run } = setup();

        expect(run(and(elemMatch('tags', eq('secret', 'x'))))).toBeUndefined();
        expect(run(and(elemMatch('tags', eq('name', 'x'))))).toEqual(and(elemMatch('tags', eq('name', 'x'))));
        expect(seen).toEqual(['user:tags.secret', 'user:tags.name', 'user:tags']);
    });

    it('should re-relativize an element replacement to the interior', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({
            name: 'user',
            filters: {
                arrays: ['tags'],
                validate: (leaf) => (leaf.field === 'tags.name' ? or(leaf, eq('tags.label', 'z')) : leaf),
            },
        }));

        const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');

        const output = applyFiltersSchemaValidation(
            and(elemMatch('tags', eq('name', 'x'))),
            scope.schema,
            undefined,
            { scope },
        );

        expect(output).toEqual(and(elemMatch('tags', or(eq('name', 'x'), eq('label', 'z')))));
    });

    it('should refuse an element replacement outside the element', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({
            name: 'user',
            filters: {
                arrays: ['tags'],
                validate: (leaf) => (leaf.field === 'tags.name' ? and(leaf, eq('tenant', 't1')) : leaf),
            },
        }));

        const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');

        expect(() => applyFiltersSchemaValidation(
            and(elemMatch('tags', eq('name', 'x'))),
            scope.schema,
            undefined,
            { scope },
        )).toThrowError(SchemaError);
    });

    it('should keep judging a key-value key by the root hook under the full name', () => {
        const { seen, run } = setup();

        run(and(eq('attributes.app.theme', 'dark')));

        expect(seen).toEqual(['user:attributes.app.theme']);
    });

    it('should accept a leaf whose owner declares no hook', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({
            name: 'user',
            schemaMapping: { realm: 'realm' },
            filters: { validate: () => undefined },
        }));
        registry.add(defineSchema({ name: 'realm' }));

        const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');
        const input = and(eq('realm.secret', 'x'));

        expect(applyFiltersSchemaValidation(input, scope.schema, undefined, { scope })).toBe(input);
    });

    it('should apply the failure policy of the owning schema', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({ name: 'user', schemaMapping: { realm: 'realm' } }));
        registry.add(defineSchema({
            name: 'realm',
            filters: { throwOnFailure: true, validate: () => undefined },
        }));

        const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');
        const input = and(eq('realm.secret', 'x'));

        expect(() => applyFiltersSchemaValidation(input, scope.schema, undefined, { scope }))
            .toThrowError(expect.objectContaining({ code: ErrorCode.KEY_VALIDATE_REJECTED }));
        // the call-time override still wins.
        expect(applyFiltersSchemaValidation(input, scope.schema, undefined, { scope, throwOnFailure: false }))
            .toBeUndefined();
    });

    it('should keep the legacy root-only dispatch without a scope', () => {
        const { seen, scope } = setup();

        applyFiltersSchemaValidation(
            new Filters(FilterCompoundOperator.AND, [new Filter(FilterFieldOperator.EQUAL, 'realm.secret', 'x')]),
            scope.schema,
        );

        expect(seen).toEqual(['user:realm.secret']);
    });

    describe('placing a replacement', () => {
        it('should refuse ITSELF returned for a dotted leaf', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({ name: 'user', schemaMapping: { realm: 'realm' } }));
            registry.add(defineSchema({
                name: 'realm',
                filters: { validate: (leaf) => and(leaf, eq(ITSELF, 'x')) },
            }));

            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');

            expect(() => applyFiltersSchemaValidation(and(eq('realm.name', 'x')), scope.schema, undefined, { scope }))
                .toThrowError(expect.objectContaining({ name: SchemaError.name, code: ErrorCode.KEY_INVALID }));
        });

        it('should refuse an element residual on the column itself', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                filters: {
                    arrays: ['tags'],
                    validate: (leaf) => (leaf.field === 'tags.name' ? and(leaf, eq('tags', 'x')) : leaf),
                },
            }));

            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');

            expect(() => applyFiltersSchemaValidation(
                and(elemMatch('tags', eq('name', 'x'))),
                scope.schema,
                undefined,
                { scope },
            )).toThrowError(expect.objectContaining({ name: SchemaError.name, code: ErrorCode.KEY_INVALID }));
        });

        it('should keep a preserved leaf preserved through owner dispatch and re-prefixing', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({ name: 'user', schemaMapping: { realm: 'realm' } }));
            registry.add(defineSchema({
                name: 'realm',
                filters: { validate: (leaf) => and(leaf, eq('tenant', 't1')) },
            }));

            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');
            const output = applyFiltersSchemaValidation(
                and(preserve(eq('realm.name', 'x'))),
                scope.schema,
                undefined,
                { scope },
            ) as Filters;
            const [replacement] = output.value as [Filters];

            expect(replacement.preserved).toBe(true);
            expect(replacement.value.map((child) => (child as IFilter).field)).toEqual(['realm.name', 'realm.tenant']);
        });

        it('should place the hook\'s own element leaf returned inside a compound', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                filters: {
                    arrays: ['tags'],
                    // the element ITSELF reaches the hook as the column path.
                    validate: (leaf) => (leaf.field === 'tags' && leaf.operator !== 'elemMatch' ?
                        and(leaf, eq('tags.label', 'z')) :
                        leaf),
                },
            }));

            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');

            const output = applyFiltersSchemaValidation(
                and(elemMatch('tags', eq(ITSELF, 'x'))),
                scope.schema,
                undefined,
                { scope },
            );

            expect(output).toEqual(and(elemMatch('tags', and(eq(ITSELF, 'x'), eq('label', 'z')))));
        });
    });

    describe('residuals under a rejected relation', () => {
        function residualScope(root?: (leaf: IFilter) => ICondition) {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                schemaMapping: { realm: 'realm' },
                ...(root ? { filters: { validate: root } } : {}),
            }));
            registry.add(defineSchema({
                name: 'realm',
                filters: { validate: (leaf) => and(leaf, preserve(eq('tenant', 't1'))) },
            }));

            return ResolutionScope.for(registry, Parameter.FILTERS, 'user');
        }

        it('should refuse the client leaf that brought an owner residual', () => {
            const scope = residualScope();

            for (const input of [and(eq('realm.name', 'x')), and(elemMatch('realm', eq('name', 'x')))]) {
                const validated = applyFiltersSchemaValidation(input, scope.schema, undefined, { scope }) as Filters;

                // without a trace: thrown as a parse error.
                let thrown : unknown;

                try {
                    pruneFiltersByRelations(validated, ['realm']);
                } catch (error) {
                    thrown = error;
                }

                expect(isParseError(thrown)).toBe(true);
                expect(thrown).toMatchObject({ code: ErrorCode.KEY_PATH_NOT_ALLOWED });

                // with a trace: recorded, under either failure policy.
                const collector = new IssueCollector();

                expect(pruneFiltersByRelations(validated, ['realm'], undefined, collector).value).toEqual([]);
                expect(collector.failed).toBe(true);
            }
        });

        it('should keep the server contradiction for a server-preserved leaf judged by an owner hook', () => {
            // the realm hook adds an unpreserved residual; the preservation
            // is the server's (a preserved leaf), so it is not an owner residual.
            const registry = new SchemaRegistry();

            registry.add(defineSchema({ name: 'user', schemaMapping: { realm: 'realm' } }));
            registry.add(defineSchema({
                name: 'realm',
                filters: { validate: (leaf) => and(leaf, eq('tenant', 't1')) },
            }));

            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');
            const validated = applyFiltersSchemaValidation(
                and(preserve(eq('realm.name', 'x'))),
                scope.schema,
                undefined,
                { scope },
            ) as Filters;

            expect(() => pruneFiltersByRelations(validated, ['realm']))
                .toThrowError(expect.objectContaining({ code: ErrorCode.SCHEMA_PRESERVED_CONDITION_PRUNED }));
        });

        it('should keep raising the server contradiction for a root residual', () => {
            const scope = residualScope((leaf) => and(leaf, preserve(eq('realm.id', 'r1'))));
            const validated = applyFiltersSchemaValidation(and(eq('name', 'x')), scope.schema, undefined, { scope }) as Filters;

            expect(() => pruneFiltersByRelations(validated, ['realm']))
                .toThrowError(expect.objectContaining({ code: ErrorCode.SCHEMA_PRESERVED_CONDITION_PRUNED }));
        });
    });
});
