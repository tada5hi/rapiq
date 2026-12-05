/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    FilterFieldOperator,
    FiltersResiduals,
    ITSELF,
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
    isParseError,
    not,
    or,
    preserve,
    pruneFiltersByRelations,
} from '../../../../../src';
import type {
    FiltersValidationOptions,
    ICondition,
    IFilter,
    IFilters,
    ObjectLiteral,
} from '../../../../../src';

// Each filter leaf is judged by the hook of the schema that owns it (relative path),
// then by the root hook (full path); a replacement lands where its fields belong.

type Hook = (leaf: IFilter) => ICondition | undefined;

/**
 * user -> realm -> owner (user). Both declare the array column `tags`,
 * user the wildcard `attributes.*`.
 */
function buildScope(user?: Hook, realm?: Hook, throwOnFailure?: { user?: boolean, realm?: boolean }) {
    const registry = new SchemaRegistry();

    registry.add(defineSchema<ObjectLiteral>({
        name: 'user',
        schemaMapping: { realm: 'realm' },
        relations: { allowed: ['realm'] },
        filters: {
            allowed: ['name', 'secret', 'tags', 'attributes.*'],
            arrays: ['tags'],
            validate: user,
            throwOnFailure: throwOnFailure?.user,
        },
    }));
    registry.add(defineSchema({
        name: 'realm',
        schemaMapping: { owner: 'user' },
        filters: {
            arrays: ['tags'],
            validate: realm,
            throwOnFailure: throwOnFailure?.realm,
        },
    }));

    return ResolutionScope.for(registry, Parameter.FILTERS, 'user');
}

function validate(scope: ResolutionScope<'filters', any>, input: IFilters, options: FiltersValidationOptions = {}) {
    return applyFiltersSchemaValidation(input, scope.schema, undefined, { scope, ...options });
}

const deny = (...fields: string[]) : Hook => (leaf) => (fields.includes(leaf.field) ? undefined : leaf);
const append = (condition: ICondition) : Hook => (leaf) => and(leaf, condition);
/** the residual is attached to every leaf but the elemMatch leaf itself */
const residual = (condition: ICondition) : Hook => (leaf) => (leaf.operator === FilterFieldOperator.ELEM_MATCH ? leaf : and(leaf, condition));
const when = (field: string, hook: Hook) : Hook => (leaf) => (leaf.field === field ? hook(leaf) : leaf);

describe('src/parser/parameter/filters/validate.ts (owner and root hooks)', () => {
    it.each<[string, IFilters, Hook | undefined, Hook | undefined, boolean]>([
        ['keep a dotted leaf its owner hook accepts', and(eq('realm.name', 'x')), undefined, deny('secret'), true],
        ['drop a dotted leaf by its owner hook', and(eq('realm.secret', 'x')), undefined, deny('secret'), false],
        ['drop a multi-hop leaf by the hook of the last hop', and(eq('realm.owner.secret', 'x')), deny('secret'), undefined, false],
        ['drop an elemMatch interior leaf by the related hook', and(elemMatch('realm', eq('secret', 'x'))), undefined, deny('secret'), false],
        ['drop the element ITSELF of a relation interior by the related hook', and(elemMatch('realm', eq(ITSELF, 'x'))), undefined, deny(ITSELF), false],
        ['drop an array element by the column-prefixed path', and(elemMatch('tags', eq('secret', 'x'))), deny('tags.secret'), undefined, false],
        ['drop a dotted leaf by the root hook under its full path', and(eq('realm.secret', 'x')), deny('realm.secret'), undefined, false],
        ['drop an interior leaf by the root hook under its full path', and(elemMatch('realm', eq('secret', 'x'))), deny('realm.secret'), undefined, false],
        [
            'drop a nested element by the root hook under its full path',
            and(elemMatch('realm', elemMatch('tags', eq('password', 'x')))),
            deny('realm.tags.password'),
            undefined,
            false,
        ],
        ['drop a key below a wildcard by the root hook under its full name', and(eq('attributes.app.theme', 'x')), deny('attributes.app.theme'), undefined, false],
    ])('should %s', async (_, input, user, realm, kept) => {
        const scope = buildScope(user, realm);

        expect(validate(scope, input)).toEqual(kept ? input : undefined);
        expect(await applyFiltersSchemaValidationAsync(input, scope.schema, undefined, { scope })).toEqual(kept ? input : undefined);
    });

    it('should show the root hook the element ITSELF as the column path', () => {
        const scope = buildScope((leaf) => (leaf.field === 'realm.tags' && leaf.operator === FilterFieldOperator.EQUAL ? undefined : leaf));

        expect(validate(scope, and(elemMatch('realm', elemMatch('tags', eq(ITSELF, 'x')))))).toBeUndefined();
    });

    it('should judge by the root hook only without a scope', () => {
        const scope = buildScope(deny('realm.secret'), deny('name'));
        const input = and(eq('realm.name', 'x'), eq('realm.secret', 'x'));

        expect(applyFiltersSchemaValidation(input, scope.schema)).toEqual(and(eq('realm.name', 'x')));
    });

    it('should apply the failure policy of the schema whose hook rejects, unless the call overrides it', () => {
        const owner = buildScope(undefined, deny('secret'), { realm: true });
        const root = buildScope(deny('realm.secret'), undefined, { user: true });
        const input = and(elemMatch('realm', eq('secret', 'x')));

        expect(() => validate(owner, input)).toThrowError(expect.objectContaining({ code: ErrorCode.KEY_VALIDATE_REJECTED }));
        expect(() => validate(root, input)).toThrowError(expect.objectContaining({ code: ErrorCode.KEY_VALIDATE_REJECTED }));
        expect(validate(owner, input, { throwOnFailure: false })).toBeUndefined();
    });

    describe('placing a replacement', () => {
        it('should re-prefix an owner replacement to the position of the leaf', () => {
            const scope = buildScope(undefined, append(eq('tenant', 't1')));

            expect(validate(scope, and(eq('realm.secret', 'x'), elemMatch('realm', eq('name', 'y'))))).toEqual(and(
                and(eq('realm.secret', 'x'), eq('realm.tenant', 't1')),
                elemMatch('realm', and(eq('name', 'y'), eq('tenant', 't1'))),
            ));
        });

        it('should wrap the owner replacement in the root replacement', () => {
            const scope = buildScope(when('realm.name', append(eq('tenant_id', 't1'))), append(eq('visible', true)));

            expect(validate(scope, and(eq('realm.name', 'x'))))
                .toEqual(and(and(and(eq('realm.name', 'x'), eq('realm.visible', true)), eq('tenant_id', 't1'))));
        });

        describe('a root replacement without the leaf', () => {
            const rebuild : Hook = (leaf) => eq(leaf.field, String(leaf.value).toLowerCase());

            it('should reject the leaf instead of dropping the owner residual', async () => {
                const input = and(eq('realm.name', 'X'));
                const scope = buildScope(rebuild, append(preserve(eq('tenant', 't1'))));

                expect(validate(scope, input)).toBeUndefined();
                expect(await applyFiltersSchemaValidationAsync(input, scope.schema, undefined, { scope })).toBeUndefined();
                expect(() => validate(buildScope(rebuild, append(preserve(eq('tenant', 't1'))), { user: true }), input))
                    .toThrowError(expect.objectContaining({ code: ErrorCode.KEY_VALIDATE_REJECTED }));
            });

            it('should place it when the owner hook returned the leaf', () => {
                expect(validate(buildScope(rebuild, (leaf) => leaf), and(eq('realm.name', 'X')))).toEqual(and(eq('realm.name', 'x')));
            });
        });

        it('should keep a preserved leaf preserved through owner dispatch', () => {
            const scope = buildScope(undefined, append(eq('tenant', 't1')));
            const [replacement] = (validate(scope, and(preserve(eq('realm.name', 'x')))) as IFilters).value as [IFilters];

            expect(replacement.preserved).toBe(true);
            expect(replacement.value.map((child) => (child as IFilter).field)).toEqual(['realm.name', 'realm.tenant']);
        });

        it('should re-relativize an element replacement to the interior', () => {
            const scope = buildScope(when('tags.name', (leaf) => or(leaf, eq('tags.label', 'z'))));

            expect(validate(scope, and(elemMatch('tags', eq('name', 'x'))))).toEqual(and(elemMatch('tags', or(eq('name', 'x'), eq('label', 'z')))));
        });

        it('should place the hook\'s own element leaf returned inside a compound', () => {
            const scope = buildScope((leaf) => (leaf.field === 'tags' && leaf.operator !== FilterFieldOperator.ELEM_MATCH ? and(leaf, eq('tags.label', 'z')) : leaf));

            expect(validate(scope, and(elemMatch('tags', eq(ITSELF, 'x'))))).toEqual(and(elemMatch('tags', and(eq(ITSELF, 'x'), eq('label', 'z')))));
        });

        it.each([eq('label', 'x'), eq(ITSELF, 'x')])('should hoist a root residual out of an array interior next to the elemMatch (%j)', async (interior) => {
            const scope = buildScope(residual(preserve(eq('tenant_id', 't1'))));
            const input = and(elemMatch('tags', interior));
            const expected = and(and(elemMatch('tags', interior), preserve(eq('tenant_id', 't1'))));

            expect(validate(scope, input)).toEqual(expected);
            expect(await applyFiltersSchemaValidationAsync(input, scope.schema, undefined, { scope })).toEqual(expected);
        });

        it('should hoist each residual through nested interiors to the schema it belongs to', () => {
            const scope = buildScope(residual(eq('tenant_id', 't1')), residual(eq('active', true)));

            expect(validate(scope, and(elemMatch('realm', elemMatch('tags', eq('label', 'x')))))).toEqual(and(and(
                elemMatch('realm', and(elemMatch('tags', eq('label', 'x')), eq('active', true))),
                eq('tenant_id', 't1'),
            )));
        });

        // hoisting ANDs the residual next to the whole elemMatch: only an `and` path keeps that meaning.
        describe.each<[string, string, IFilters, IFilters]>([
            [
                'an or branch',
                'tags.label',
                and(elemMatch('tags', or(eq('label', 'a'), eq('kind', 'b')))),
                and(elemMatch('tags', or(eq('kind', 'b')))),
            ],
            [
                'a not',
                'tags.label',
                and(elemMatch('tags', and(eq('kind', 'b'), not(eq('label', 'a'))))),
                and(elemMatch('tags', and(eq('kind', 'b')))),
            ],
            [
                'an or branch of an enclosing interior',
                'realm.tags.label',
                and(elemMatch('realm', or(elemMatch('tags', eq('label', 'a')), eq('name', 'n')))),
                and(elemMatch('realm', or(eq('name', 'n')))),
            ],
        ])('a residual hoisted out of %s', (_, field, input, expected) => {
            it('should reject the leaf instead of binding the residual outside', async () => {
                const hook = when(field, append(eq('tenant_id', 't1')));
                const scope = buildScope(hook);

                expect(validate(scope, input)).toEqual(expected);
                expect(await applyFiltersSchemaValidationAsync(input, scope.schema, undefined, { scope })).toEqual(expected);
                expect(() => validate(buildScope(hook, undefined, { user: true }), input))
                    .toThrowError(expect.objectContaining({ code: ErrorCode.KEY_VALIDATE_REJECTED }));
            });
        });

        it('should hoist a residual out of an and branch', async () => {
            const scope = buildScope(when('tags.label', append(eq('tenant_id', 't1'))));
            const input = and(elemMatch('tags', and(eq('label', 'a'), eq('kind', 'b'))));
            const expected = and(and(elemMatch('tags', and(eq('label', 'a'), eq('kind', 'b'))), eq('tenant_id', 't1')));

            expect(validate(scope, input)).toEqual(expected);
            expect(await applyFiltersSchemaValidationAsync(input, scope.schema, undefined, { scope })).toEqual(expected);
        });

        it('should keep a residual on the element inside the element', () => {
            const scope = buildScope(when('tags.label', append(eq('tags.kind', 'k'))));

            expect(validate(scope, and(elemMatch('tags', eq('label', 'x'))))).toEqual(and(elemMatch('tags', and(eq('label', 'x'), eq('kind', 'k')))));
        });

        it.each<[string, IFilters, Hook | undefined, Hook | undefined]>([
            ['ITSELF returned for a dotted leaf', and(eq('realm.name', 'x')), undefined, append(eq(ITSELF, 'x'))],
            ['a residual on the column path itself', and(elemMatch('tags', eq('label', 'x'))), when('tags.label', append(eq('tags', 'x'))), undefined],
            [
                'a related replacement leaving nothing inside the element',
                and(elemMatch('realm', elemMatch('tags', eq('label', 'x')))),
                undefined,
                when('tags.label', () => eq('kind', 'k')),
            ],
            [
                'a related conjunct mixing element and outside fields',
                and(elemMatch('realm', elemMatch('tags', eq('label', 'x')))),
                undefined,
                when('tags.label', append(or(eq('tags.kind', 'k'), eq('active', true)))),
            ],
        ])('should reject the leaf for %s', (_, input, user, realm) => {
            expect(validate(buildScope(user, realm), input)).toBeUndefined();
            expect(() => validate(buildScope(user, realm, { user: true, realm: true }), input))
                .toThrowError(expect.objectContaining({ code: ErrorCode.KEY_VALIDATE_REJECTED }));
        });

        // the client chooses the spelling: an elemMatch interior must not turn the root hook's result into a 500.
        describe.each<[string, string, IFilters, IFilters]>([
            ['a relation interior', 'realm.name', and(elemMatch('realm', eq('name', 'x'))), and(eq('realm.name', 'x'))],
            ['an array element', 'tags.label', and(elemMatch('tags', eq('label', 'x'))), and(eq('tags.label', 'x'))],
            ['a related array element', 'realm.tags.label', and(elemMatch('realm', elemMatch('tags', eq('label', 'x')))), and(eq('realm.tags.label', 'x'))],
        ])('a root replacement that cannot be placed in %s', (_, field, interior, dotted) => {
            it.each<[string, Hook, ICondition]>([
                ['nothing left at the leaf', when(field, () => eq('realm_id', 'r1')), and(eq('realm_id', 'r1'))],
                ['a conjunct mixing inside and outside fields', when(field, (leaf) => or(leaf, eq('public', true))), and(or(dotted.value[0]!, eq('public', true)))],
            ])('should reject the leaf for %s, but place it for the dotted spelling', async (__, hook, placed) => {
                const scope = buildScope(hook);
                const strict = buildScope(hook, undefined, { user: true });
                const collector = new IssueCollector();

                expect(validate(scope, interior)).toBeUndefined();
                expect(await applyFiltersSchemaValidationAsync(interior, scope.schema, undefined, { scope })).toBeUndefined();
                expect(() => validate(strict, interior)).toThrowError(expect.objectContaining({ code: ErrorCode.KEY_VALIDATE_REJECTED }));
                expect(validate(strict, interior, { issueCollector: collector })).toBeUndefined();
                expect(collector.failed).toBe(true);
                expect(validate(scope, dotted)).toEqual(placed);
            });
        });
    });

    describe('a preserved residual under a rejected relation', () => {
        it.each([and(eq('realm.name', 'x')), and(elemMatch('realm', eq('name', 'x')))])('should refuse the client leaf an owner residual came with (%j)', (input) => {
            const residuals = new FiltersResiduals();
            const validated = validate(buildScope(undefined, append(preserve(eq('tenant', 't1')))), input, { residuals }) as IFilters;
            const collector = new IssueCollector();
            let thrown : unknown;

            // without a trace it is thrown as a client error, with one it is recorded.
            try {
                pruneFiltersByRelations(validated, ['realm'], undefined, undefined, residuals);
            } catch (error) {
                thrown = error;
            }

            expect(isParseError(thrown) && thrown.code).toBe(ErrorCode.KEY_PATH_NOT_ALLOWED);
            expect(pruneFiltersByRelations(validated, ['realm'], undefined, collector, residuals).value).toEqual([]);
            expect(collector.failed).toBe(true);
        });

        // the record belongs to one parse: no module state carries it into another.
        it.each([undefined, new FiltersResiduals()])('should judge an owner residual by the root verdict without its parse\'s record (%#)', (other) => {
            const scope = buildScope(undefined, append(preserve(eq('tenant', 't1'))));
            const validated = validate(scope, and(eq('realm.name', 'x')), { residuals: new FiltersResiduals() }) as IFilters;

            expect(() => pruneFiltersByRelations(validated, ['realm'], undefined, undefined, other))
                .toThrowError(expect.objectContaining({ code: ErrorCode.SCHEMA_PRESERVED_CONDITION_PRUNED }));
        });

        it.each<[string, IFilters, Hook | undefined, Hook | undefined]>([
            ['a server-preserved leaf judged by an owner hook', and(preserve(eq('realm.name', 'x'))), undefined, append(eq('tenant', 't1'))],
            ['a root residual', and(eq('name', 'x')), append(preserve(eq('realm.id', 'r1'))), undefined],
        ])('should keep the server contradiction for %s', (_, input, user, realm) => {
            const validated = validate(buildScope(user, realm), input) as IFilters;

            expect(() => pruneFiltersByRelations(validated, ['realm']))
                .toThrowError(expect.objectContaining({ code: ErrorCode.SCHEMA_PRESERVED_CONDITION_PRUNED }));
        });
    });
});
