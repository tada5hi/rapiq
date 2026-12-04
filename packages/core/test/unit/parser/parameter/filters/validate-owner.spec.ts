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

    it('should judge a multi-hop leaf by the hook of the last hop, then by the root hook', () => {
        const { seen, run } = setup();

        expect(run(and(eq('realm.owner.secret', 'x')))).toBeUndefined();
        expect(run(and(eq('realm.owner.name', 'x')))).toEqual(and(eq('realm.owner.name', 'x')));
        // a rejection by the owner hook ends the judgement.
        expect(seen).toEqual(['user:secret', 'user:name', 'user:realm.owner.name']);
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
        expect(seen).toEqual(['realm:name', 'user:realm.name', 'user:realm']);
    });

    it('should judge the element ITSELF of a relation interior by the related schema', () => {
        const { seen, run } = setup();

        run(and(elemMatch('realm', eq(ITSELF, 'x'))));

        // the root hook sees the related record as the relation path, the
        // operator telling it apart from the elemMatch leaf that follows.
        expect(seen).toEqual([`realm:${ITSELF}`, 'user:realm', 'user:realm']);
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

    it('should hoist an element replacement outside the element next to the elemMatch leaf', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({
            name: 'user',
            filters: {
                arrays: ['tags'],
                validate: (leaf) => (leaf.field === 'tags.name' ? and(leaf, eq('tenant', 't1')) : leaf),
            },
        }));

        const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');

        expect(applyFiltersSchemaValidation(
            and(elemMatch('tags', eq('name', 'x'))),
            scope.schema,
            undefined,
            { scope },
        )).toEqual(and(and(elemMatch('tags', eq('name', 'x')), eq('tenant', 't1'))));
    });

    it('should keep judging a key-value key by the root hook under the full name', () => {
        const { seen, run } = setup();

        run(and(eq('attributes.app.theme', 'dark')));

        expect(seen).toEqual(['user:attributes.app.theme']);
    });

    it('should leave a leaf whose owner declares no hook to the root hook', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({
            name: 'user',
            schemaMapping: { realm: 'realm' },
            filters: { validate: () => undefined },
        }));
        registry.add(defineSchema({ name: 'realm' }));

        const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');
        const input = and(eq('realm.secret', 'x'));

        expect(applyFiltersSchemaValidation(input, scope.schema, undefined, { scope })).toBeUndefined();

        const open = new SchemaRegistry();

        open.add(defineSchema({
            name: 'user', 
            schemaMapping: { realm: 'realm' }, 
            filters: { validate: (leaf) => leaf }, 
        }));
        open.add(defineSchema({ name: 'realm' }));

        const openScope = ResolutionScope.for(open, Parameter.FILTERS, 'user');

        expect(applyFiltersSchemaValidation(input, openScope.schema, undefined, { scope: openScope })).toBe(input);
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

describe('src/parser/parameter/filters/validate.ts (root hook)', () => {
    /**
     * user -> realm (registered); both declare the JSON array column
     * `tags`. By default the root hook records what it saw and rejects
     * `realm.secret`, `realm.tags.password` and `tags.password`; the realm
     * hook records what it saw and accepts everything.
     */
    function setup(root?: (leaf: IFilter) => ICondition | undefined) {
        const seen : string[] = [];
        const registry = new SchemaRegistry();
        const denied = ['realm.secret', 'realm.tags.password', 'tags.password'];

        registry.add(defineSchema({
            name: 'user',
            schemaMapping: { realm: 'realm' },
            filters: {
                arrays: ['tags'],
                validate: root ?? ((leaf) => {
                    seen.push(`user:${leaf.field}:${leaf.operator}`);

                    return denied.includes(leaf.field) ? undefined : leaf;
                }),
            },
        }));
        registry.add(defineSchema({
            name: 'realm',
            filters: {
                arrays: ['tags'],
                validate: (leaf) => {
                    seen.push(`realm:${leaf.field}:${leaf.operator}`);

                    return leaf;
                },
            },
        }));

        const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');
        const run = (input: ICondition) => applyFiltersSchemaValidation(input, scope.schema, undefined, { scope });
        const runAsync = (input: ICondition) => applyFiltersSchemaValidationAsync(input, scope.schema, undefined, { scope });

        return {
            seen, 
            run, 
            runAsync, 
        };
    }

    it('should keep rejecting a dotted leaf the root hook rejects with the related schema registered', async () => {
        const {
            seen, 
            run, 
            runAsync, 
        } = setup();

        expect(run(and(eq('realm.secret', 'x')))).toBeUndefined();
        expect(await runAsync(and(eq('realm.secret', 'x')))).toBeUndefined();
        // the owner hook still runs, first.
        expect(seen).toEqual([
            'realm:secret:eq',
            'user:realm.secret:eq',
            'realm:secret:eq',
            'user:realm.secret:eq',
        ]);
    });

    it('should show the root hook an elemMatch interior leaf under its full path', () => {
        const { seen, run } = setup();

        expect(run(and(elemMatch('realm', eq('secret', 'x'))))).toBeUndefined();
        expect(seen).toEqual(['realm:secret:eq', 'user:realm.secret:eq']);
    });

    it('should show the root hook an element interior leaf under its full path', () => {
        const { seen, run } = setup();

        expect(run(and(elemMatch('tags', eq('password', 'x'))))).toBeUndefined();
        expect(run(and(elemMatch('realm', elemMatch('tags', eq('password', 'x')))))).toBeUndefined();
        expect(seen).toEqual([
            // a column of the root: the root owns it, one judgement.
            'user:tags.password:eq',
            // a column of the realm: the realm hook relative, then the root.
            'realm:tags.password:eq',
            'user:realm.tags.password:eq',
        ]);
    });

    it('should show the root hook the element ITSELF as the column path', () => {
        const { seen, run } = setup();

        const input = and(elemMatch('realm', elemMatch('tags', eq(ITSELF, 'x'))));

        expect(run(input)).toBe(input);
        // the operator tells the element leaf apart from the elemMatch leaf.
        expect(seen).toEqual([
            'realm:tags:eq',
            'user:realm.tags:eq',
            'realm:tags:elemMatch',
            'user:realm.tags:elemMatch',
            'user:realm:elemMatch',
        ]);
    });

    it('should wrap the owner hook replacement in the root hook replacement', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({
            name: 'user',
            schemaMapping: { realm: 'realm' },
            filters: { validate: (leaf) => (leaf.field === 'realm.name' ? and(leaf, eq('tenant_id', 't1')) : leaf) },
        }));
        registry.add(defineSchema({
            name: 'realm',
            filters: { validate: (leaf) => and(leaf, eq('visible', true)) },
        }));

        const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');

        expect(applyFiltersSchemaValidation(and(eq('realm.name', 'x')), scope.schema, undefined, { scope }))
            .toEqual(and(and(and(eq('realm.name', 'x'), eq('realm.visible', true)), eq('tenant_id', 't1'))));
    });

    it('should apply the failure policy of the root schema to a leaf the root hook rejects', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({
            name: 'user',
            schemaMapping: { realm: 'realm' },
            filters: { throwOnFailure: true, validate: (leaf) => (leaf.field === 'realm.secret' ? undefined : leaf) },
        }));
        registry.add(defineSchema({ name: 'realm', filters: { validate: (leaf) => leaf } }));

        const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');

        expect(() => applyFiltersSchemaValidation(
            and(elemMatch('realm', eq('secret', 'x'))),
            scope.schema,
            undefined,
            { scope },
        )).toThrowError(expect.objectContaining({ code: ErrorCode.KEY_VALIDATE_REJECTED }));
    });

    describe('hoisting a residual out of an elemMatch interior', () => {
        function tenant(leaf: IFilter) : ICondition {
            return leaf.operator === FilterFieldOperator.ELEM_MATCH ?
                leaf :
                and(leaf, preserve(eq('tenant_id', 't1')));
        }

        it('should hoist a root residual next to a JSON array elemMatch', () => {
            const { run } = setup(tenant);

            for (const interior of [eq('label', 'x'), eq(ITSELF, 'x')]) {
                expect(run(and(elemMatch('tags', interior))))
                    .toEqual(and(and(elemMatch('tags', interior), preserve(eq('tenant_id', 't1')))));
            }
        });

        it('should hoist a root residual next to a relation elemMatch', () => {
            const { run } = setup(tenant);

            expect(run(and(elemMatch('realm', eq('name', 'x')))))
                .toEqual(and(and(elemMatch('realm', eq('name', 'x')), preserve(eq('tenant_id', 't1')))));
        });

        it('should hoist a residual through nested interiors to the position it belongs to', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema({
                name: 'user',
                schemaMapping: { realm: 'realm' },
                filters: {
                    validate: (leaf) => (leaf.operator === FilterFieldOperator.ELEM_MATCH ?
                        leaf :
                        and(leaf, eq('tenant_id', 't1'))),
                },
            }));
            registry.add(defineSchema({
                name: 'realm',
                filters: {
                    arrays: ['tags'],
                    validate: (leaf) => (leaf.operator === FilterFieldOperator.ELEM_MATCH ?
                        leaf :
                        and(leaf, eq('active', true))),
                },
            }));

            const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');

            // the realm residual lands in the realm interior, the root one at the root.
            expect(applyFiltersSchemaValidation(
                and(elemMatch('realm', elemMatch('tags', eq('label', 'x')))),
                scope.schema,
                undefined,
                { scope },
            )).toEqual(and(and(
                elemMatch('realm', and(elemMatch('tags', eq('label', 'x')), eq('active', true))),
                eq('tenant_id', 't1'),
            )));
        });

        it('should keep a residual on the element inside the element', () => {
            const { run } = setup((leaf) => (leaf.field === 'tags.label' ? and(leaf, eq('tags.kind', 'k')) : leaf));

            expect(run(and(elemMatch('tags', eq('label', 'x')))))
                .toEqual(and(elemMatch('tags', and(eq('label', 'x'), eq('kind', 'k')))));
        });

        it('should refuse a root residual on the column path itself', () => {
            const { run } = setup((leaf) => (leaf.field === 'tags.label' ? and(leaf, eq('tags', 'x')) : leaf));

            expect(() => run(and(elemMatch('tags', eq('label', 'x')))))
                .toThrowError(expect.objectContaining({ name: SchemaError.name, code: ErrorCode.KEY_INVALID }));
        });

        it('should refuse a conjunct mixing element and outside fields', () => {
            const { run } = setup((leaf) => (leaf.field === 'tags.label' ?
                and(leaf, or(eq('tags.kind', 'k'), eq('tenant_id', 't1'))) :
                leaf));

            expect(() => run(and(elemMatch('tags', eq('label', 'x')))))
                .toThrowError(expect.objectContaining({ name: SchemaError.name, code: ErrorCode.KEY_INVALID }));
        });

        it('should refuse a replacement leaving nothing inside the element', () => {
            const { run } = setup((leaf) => (leaf.field === 'tags.label' ? eq('tenant_id', 't1') : leaf));

            expect(() => run(and(elemMatch('tags', eq('label', 'x')))))
                .toThrowError(expect.objectContaining({ name: SchemaError.name, code: ErrorCode.KEY_INVALID }));
        });

        it('should hoist the same way through the async driver', async () => {
            const { runAsync } = setup(tenant);

            expect(await runAsync(and(elemMatch('tags', eq('label', 'x')))))
                .toEqual(and(and(elemMatch('tags', eq('label', 'x')), preserve(eq('tenant_id', 't1')))));
        });
    });
});
