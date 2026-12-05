/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    ErrorMessage,
    FieldsParseError,
    MAX_ISSUES,
    Parameter,
    ParseError,
    SchemaRegistry,
    SortDirection,
    defineSchema,
    eq,
    extractIssueParameter,
    isParseError,
    preserve,
} from '@rapiq/core';
import { flattenIssueItems, isIssueItem } from '@ebec/core';
import type { Issue } from '@ebec/core';
import {
    SimpleFieldsParser,
    SimpleFiltersParser,
    SimplePaginationParser,
    SimpleParser,
} from '../../../src';
import { expectRejected } from '../../data';
import type { User } from '../../data';

const buildRegistry = (throwOnFailure?: boolean) => {
    const registry = new SchemaRegistry();

    registry.add(defineSchema<User>({
        name: 'user',
        throwOnFailure,
        fields: { allowed: ['id', 'name', 'email'] },
        filters: { allowed: ['id', 'name'] },
        relations: { allowed: ['items'] },
        pagination: { maxLimit: 50 },
        sorts: { allowed: ['id', 'name'], default: { name: 'DESC' } },
        schemaMapping: { items: 'item' },
    }));

    registry.add(defineSchema({
        name: 'item',
        throwOnFailure,
        fields: { allowed: ['id'] },
        filters: { allowed: ['id'] },
        sorts: { allowed: ['id'] },
    }));

    return registry;
};

/**
 * The trace has exactly one channel: the error a parse raises. A parse that
 * raises nothing discards it.
 */
const trace = (run: () => unknown) : { error?: ParseError, issues: readonly Issue[] } => {
    try {
        run();
    } catch (e) {
        const error = e as ParseError;

        return { error, issues: error.issues ?? [] };
    }

    return { issues: [] };
};

const traceAsync = async (run: () => Promise<unknown>) : Promise<{
    error?: ParseError,
    issues: readonly Issue[],
}> => {
    try {
        await run();
    } catch (e) {
        const error = e as ParseError;

        return { error, issues: error.issues ?? [] };
    }

    return { issues: [] };
};

const findIssue = (
    issues: readonly Issue[],
    parameter: `${Parameter}`,
    code?: `${ErrorCode}`,
) => issues.filter(isIssueItem).find((issue) => extractIssueParameter(issue) === parameter &&
    (typeof code === 'undefined' || issue.code === code));

describe('src/parser: issue traces', () => {
    describe('the raise condition', () => {
        it('should raise nothing while the policy drops', () => {
            const parser = new SimpleParser(buildRegistry());

            const query = parser.parse({ fields: ['id', 'secret'] }, { schema: 'user' });

            expect(query.fields.value.map((field) => field.name)).toEqual(['id']);
        });

        it('should raise one general failure once the policy throws', () => {
            const parser = new SimpleParser(buildRegistry(true));

            const { error, issues } = trace(() => parser.parse({ fields: ['id', 'secret'] }, { schema: 'user' }));

            // one error for the request, never the first violation's own class:
            // a parse can reject input in several parameters at once, and an
            // error naming one of them describes a subset of what went wrong
            expect(error).toBeInstanceOf(ParseError);
            expect(error?.code).toBe(ErrorCode.INPUT_REJECTED);
            expect(error?.constructor).toBe(ParseError);

            expect(issues).toHaveLength(1);
            expect(issues[0]).toEqual({
                type: 'item',
                code: ErrorCode.KEY_NOT_ALLOWED,
                path: ['secret'],
                message: ErrorMessage.keyNotPermitted('secret'),
                // rapiq's two meta keys: neither is reconstructible from the
                // path, which is what earns them a place there
                meta: { parameter: Parameter.FIELDS, key: 'secret' },
            });
        });
    });

    describe('what a failure is raised as', () => {
        it('should name the parameter when a single-parameter parse fails', () => {
            const parser = new SimpleFieldsParser(buildRegistry(true));

            const { error } = trace(() => parser.parse(['secret'], { schema: 'user' }));

            // the caller asked about one parameter, so saying which one is the
            // whole truth, and it is the class that parameter always threw
            expect(error).toBeInstanceOf(FieldsParseError);
            expect(error?.code).toBe(ErrorCode.INPUT_REJECTED);
        });

        it('should name it for a parameter driver too', () => {
            const parser = new SimpleFieldsParser(buildRegistry(true));

            const { error } = trace(() => parser.parseParameter(['secret'], { schema: 'user' }, []));

            expect(error).toBeInstanceOf(FieldsParseError);
        });

        it('should name none when a query parse fails', () => {
            const parser = new SimpleParser(buildRegistry(true));

            const { error, issues } = trace(() => parser.parse({
                fields: ['nope1'],
                filters: { nope2: 'x' },
            }, { schema: 'user' }));

            // two parameters rejected input: naming one would describe a
            // subset, so the sub-parser failures are merged into a general one
            expect(error?.constructor).toBe(ParseError);
            expect(error).not.toBeInstanceOf(FieldsParseError);
            expect(issues.map((issue) => extractIssueParameter(issue))).toEqual([
                Parameter.FIELDS,
                Parameter.FILTERS,
            ]);
        });
    });

    describe('aggregation', () => {
        it('should validate every supplied parameter under empty allow-lists', async () => {
            const lockedRegistry = new SchemaRegistry();

            lockedRegistry.add(defineSchema({
                name: 'locked',
                throwOnFailure: true,
                fields: { allowed: [], default: [] },
                filters: { allowed: [] },
                relations: { allowed: [] },
                sort: { allowed: [] },
            }));

            const parser = new SimpleParser(lockedRegistry);
            const input = {
                fields: ['id'],
                filters: { id: '1' },
                relations: ['items'],
                sorts: ['id'],
            };

            const results = [
                trace(() => parser.parse(input, { schema: 'locked' })),
                await traceAsync(() => parser.parseAsync(input, { schema: 'locked' })),
            ];

            for (const { issues } of results) {
                expect(issues
                    .filter((issue) => issue.code === ErrorCode.KEY_NOT_ALLOWED)
                    .map((issue) => [extractIssueParameter(issue), issue.path]))
                    .toEqual([
                        [Parameter.RELATIONS, ['items']],
                        [Parameter.FIELDS, ['id']],
                        [Parameter.FILTERS, ['id']],
                        [Parameter.SORTS, ['id']],
                    ]);
            }
        });

        it('should validate malformed supplied parameters under empty allow-lists', async () => {
            const lockedRegistry = new SchemaRegistry();

            lockedRegistry.add(defineSchema({
                name: 'locked',
                throwOnFailure: true,
                fields: { allowed: [], default: [] },
                filters: { allowed: [] },
                relations: { allowed: [] },
                sort: { allowed: [] },
            }));

            const parser = new SimpleParser(lockedRegistry);
            const input = {
                fields: [500],
                filters: 500,
                relations: [500],
                sorts: [500],
            };

            const results = [
                trace(() => parser.parse(input, { schema: 'locked' })),
                await traceAsync(() => parser.parseAsync(input, { schema: 'locked' })),
            ];

            for (const { issues } of results) {
                expect(issues
                    .filter(isIssueItem)
                    .filter((issue) => issue.code === ErrorCode.INPUT_INVALID)
                    .map((issue) => [extractIssueParameter(issue), issue.path, issue.received]))
                    .toEqual([
                        [Parameter.RELATIONS, [], 500],
                        [Parameter.FIELDS, [], 500],
                        [Parameter.FILTERS, [], 500],
                        [Parameter.SORTS, [], 500],
                    ]);
            }
        });

        it('should preserve drop-mode defaults under empty allow-lists', () => {
            const parser = new SimpleParser();
            const schema = defineSchema({
                filters: { allowed: [], default: eq('status', 'active') },
                sort: { allowed: [], default: { created_at: 'DESC' } },
            });

            const query = parser.parse({
                filters: { id: '1' },
                sorts: ['id'],
            }, { schema });

            expect(query.filters.value).toEqual([eq('status', 'active')]);
            expect(query.sorts.value.map((sort) => [sort.name, sort.operator]))
                .toEqual([['created_at', SortDirection.DESC]]);
        });

        it('should report every parameter rather than only the first', () => {
            const parser = new SimpleParser(buildRegistry(true));

            const { error, issues } = trace(() => parser.parse({
                fields: ['nope1'],
                filters: { nope2: 'x' },
                sorts: ['nope3'],
                relations: ['nope4'],
            }, { schema: 'user' }));

            expect(error?.code).toBe(ErrorCode.INPUT_REJECTED);
            expect(issues.length).toBeGreaterThanOrEqual(4);

            expect(findIssue(issues, Parameter.FIELDS)).toBeDefined();
            expect(findIssue(issues, Parameter.FILTERS)).toBeDefined();
            expect(findIssue(issues, Parameter.SORTS)).toBeDefined();
            expect(findIssue(issues, Parameter.RELATIONS)).toBeDefined();
        });

        it('should aggregate the keys of one parameter', () => {
            const parser = new SimpleParser(buildRegistry(true));

            const { issues } = trace(() => parser.parse({ fields: ['a', 'b', 'c'] }, { schema: 'user' }));

            expect(issues.map((issue) => issue.path)).toEqual([['a'], ['b'], ['c']]);
        });

        it('should keep a parameter abort from hiding the others', () => {
            const parser = new SimpleParser(buildRegistry(true));

            const { error, issues } = trace(() => parser.parse({
                filters: 'not-an-object',
                sorts: ['nope'],
            }, { schema: 'user' }));

            expect(error?.code).toBe(ErrorCode.INPUT_REJECTED);
            expect(findIssue(issues, Parameter.FILTERS, ErrorCode.INPUT_INVALID)).toBeDefined();
            expect(findIssue(issues, Parameter.SORTS)).toBeDefined();
        });

        it('should report the raw client key of a rejected relation path', () => {
            const parser = new SimpleParser(buildRegistry(true));

            const { issues } = trace(() => parser.parse({ filters: { 'items.secret': 'x' } }, { schema: 'user' }));

            const issue = findIssue(issues, Parameter.FILTERS);

            // the canonical position is complete; `key` is the raw spelling
            // at the position that failed, which is what alias mapping makes
            // worth keeping
            expect(issue?.path).toEqual(['items', 'secret']);
            expect(issue?.meta?.key).toBe('secret');
        });

        it('should cap a hostile trace', () => {
            const parser = new SimpleParser(buildRegistry(true));

            const fields : string[] = [];

            for (let i = 0; i < MAX_ISSUES + 50; i++) {
                fields.push(`nope${i}`);
            }

            const { issues } = trace(() => parser.parse({ fields }, { schema: 'user' }));

            expect(issues).toHaveLength(MAX_ISSUES);
        });
    });

    describe('what rides along', () => {
        it('should locate nested invalid values in every simple normalizer', async () => {
            const parser = new SimpleParser(buildRegistry(true));
            const input = {
                fields: { items: [500] },
                relations: { items: 500 },
                sorts: { items: { id: 500 } },
            };

            for (const result of [
                trace(() => parser.parse(input, { schema: 'user' })),
                await traceAsync(() => parser.parseAsync(input, { schema: 'user' })),
            ]) {
                expect(findIssue(result.issues, Parameter.FIELDS, ErrorCode.INPUT_INVALID))
                    .toMatchObject({ path: ['items'], received: 500 });
                expect(findIssue(result.issues, Parameter.RELATIONS, ErrorCode.INPUT_INVALID))
                    .toMatchObject({ path: ['items'], received: 500 });
                expect(findIssue(result.issues, Parameter.SORTS, ErrorCode.INPUT_INVALID))
                    .toMatchObject({ path: ['items', 'id'], received: 500 });
            }
        });

        it('should expand dotted input locations in every simple normalizer', async () => {
            const parser = new SimpleParser(buildRegistry(true));
            const input = {
                fields: { 'items.id': [500] },
                relations: { 'items.id': 500 },
                sorts: { 'items.id': 500 },
            };

            for (const result of [
                trace(() => parser.parse(input, { schema: 'user' })),
                await traceAsync(() => parser.parseAsync(input, { schema: 'user' })),
            ]) {
                expect(findIssue(result.issues, Parameter.FIELDS, ErrorCode.INPUT_INVALID))
                    .toMatchObject({ path: ['items', 'id'], received: 500 });
                expect(findIssue(result.issues, Parameter.RELATIONS, ErrorCode.INPUT_INVALID))
                    .toMatchObject({ path: ['items', 'id'], received: 500 });
                expect(findIssue(result.issues, Parameter.SORTS, ErrorCode.INPUT_INVALID))
                    .toMatchObject({ path: ['items', 'id'], received: 500 });
            }
        });

        it('should report every non-string relation object value', async () => {
            const parser = new SimpleParser(buildRegistry(true));
            const values = [undefined, null, true, 500, [], {}];

            for (const value of values) {
                for (const result of [
                    trace(() => parser.parse({ relations: { items: value } }, { schema: 'user' })),
                    await traceAsync(() => parser.parseAsync({ relations: { items: value } }, { schema: 'user' })),
                ]) {
                    const issue = findIssue(result.issues, Parameter.RELATIONS, ErrorCode.INPUT_INVALID);

                    expect(issue).toMatchObject({ path: ['items'] });
                    expect(issue).toHaveProperty('received', value);
                }
            }
        });

        it('should silently drop invalid relation object values under a dropping policy', async () => {
            const parser = new SimpleParser(buildRegistry());

            for (const query of [
                parser.parse({ relations: { items: 500 } }, { schema: 'user' }),
                await parser.parseAsync({ relations: { items: 500 } }, { schema: 'user' }),
            ]) {
                expect(query.relations.value).toEqual([]);
            }
        });

        it('should carry a clamped pagination limit', () => {
            const parser = new SimpleParser(buildRegistry(true));

            const { error, issues } = trace(() => parser.parse({ pagination: { limit: 500 } }, { schema: 'user' }));

            expect(error?.code).toBe(ErrorCode.INPUT_REJECTED);
            expect(findIssue(issues, Parameter.PAGINATION)).toEqual({
                type: 'item',
                code: ErrorCode.LIMIT_EXCEEDED,
                path: ['limit'],
                received: 500,
                message: ErrorMessage.limitExceeded(50),
                meta: { parameter: Parameter.PAGINATION },
            });
        });

        it('should carry an unusable pagination value', () => {
            const parser = new SimpleParser(buildRegistry(true));

            const { issues } = trace(() => parser.parse({ pagination: { offset: 'abc' } }, { schema: 'user' }));

            const issue = findIssue(issues, Parameter.PAGINATION, ErrorCode.KEY_VALUE_INVALID);

            expect(issue?.path).toEqual(['offset']);
            expect(issue?.received).toBe('abc');
        });

        it('should report the rejection a substitution followed, and nothing else', () => {
            const parser = new SimpleParser(buildRegistry(true));

            const { issues } = trace(() => parser.parse({ sorts: ['nope'] }, { schema: 'user' }));

            // every issue is a failure: the rejected key is the trace, and the
            // schema default that replaced it is ordinary operation
            expect(issues).toHaveLength(1);
            expect(findIssue(issues, Parameter.SORTS, ErrorCode.KEY_NOT_ALLOWED)?.path)
                .toEqual(['nope']);
        });

        it('should carry an input of the wrong shape', () => {
            const parser = new SimpleParser(buildRegistry(true));

            const { issues } = trace(() => parser.parse({ pagination: 'nope' }, { schema: 'user' }));

            expect(findIssue(issues, Parameter.PAGINATION, ErrorCode.INPUT_INVALID)).toBeDefined();
        });
    });

    describe('ordering', () => {
        it('should raise the relation rejection, not the pruning conflict it causes', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema<User>({
                name: 'user',
                throwOnFailure: true,
                filters: { allowed: ['id'], default: preserve(eq('items.id', '1')) },
                relations: { allowed: ['items'], validate: () => false },
                schemaMapping: { items: 'item' },
            }));
            registry.add(defineSchema({ name: 'item', filters: { allowed: ['id'] } }));

            const parser = new SimpleParser(registry);

            // pruning a preserved condition off a rejected relation is a
            // SchemaError, but it is a CONSEQUENCE of the rejection: what
            // reaches the client is the rejection that caused it
            const { error, issues } = trace(() => parser.parse({ relations: ['items'] }, { schema: 'user' }));

            expect(error?.code).toBe(ErrorCode.INPUT_REJECTED);
            expect(issues).toHaveLength(1);
            expect(issues[0]?.code).toBe(ErrorCode.KEY_VALIDATE_REJECTED);
        });

        it('should let an earlier rejection win over a later abort', () => {
            const parser = new SimpleParser(buildRegistry(true));

            const { error, issues } = trace(() => parser.parse({
                fields: ['nope'],
                filters: 'not-an-object',
            }, { schema: 'user' }));

            // the abort is recorded behind the rejection that preceded it,
            // and neither of them decides what the parse raises
            expect(error?.code).toBe(ErrorCode.INPUT_REJECTED);
            expect(issues[0]?.code).toBe(ErrorCode.KEY_NOT_ALLOWED);
            expect(issues.length).toBeGreaterThan(1);
        });
    });

    describe('parameter drivers', () => {
        it('should raise a violation it recorded when driven directly', () => {
            const parser = new SimpleFieldsParser(buildRegistry(true));

            // parseParameter is the query orchestrator's driver, but nothing
            // stops a caller from using it: whoever starts a trace raises it,
            // so a rejection never degrades into a silent drop
            expect(() => parser.parseParameter(['nope'], { schema: 'user' }, []))
                .toThrow(ParseError);
        });

        it('should carry the trace on an abort it was driven through', () => {
            const parser = new SimpleFiltersParser(buildRegistry());

            // the driver method has the same obligation as the entry point:
            // a structural abort ends the parameter by throwing, so it has to
            // be recorded on the way out or the trace comes back empty
            const { error, issues } = trace(() => parser.parseParameter(
                JSON.parse('{"__proto__":{"x":1}}'),
                { schema: 'user' },
                [],
            ));

            expect(error?.code).toBe(ErrorCode.INPUT_REJECTED);
            expect(issues).toHaveLength(1);
            expect(issues[0]?.code).toBe(ErrorCode.INPUT_INVALID);
        });

        it('should reject rather than throw from the async driver', async () => {
            const parser = new SimplePaginationParser(buildRegistry(true));

            // the body raises synchronously, so a driver that only wraps its
            // result would throw before the promise exists and a caller's
            // `.catch()` would never see it
            await expect(parser.parseParameterAsync({ limit: 500 }, { schema: 'user' }, []))
                .rejects.toThrow(ParseError);
        });

        it('should carry the trace on every standalone abort', () => {
            const registry = buildRegistry();

            // a structural abort ends its parameter by throwing rather than
            // by dropping a key, so it has to be recorded on the way out
            const cases : (() => unknown)[] = [
                () => new SimpleFiltersParser(registry).parse(JSON.parse('{"constructor":{"x":1}}'), { schema: 'user' }),
                () => new SimpleParser(registry).parseFilters(JSON.parse('{"__proto__":{"x":1}}'), { schema: 'user' }),
                () => new SimpleParser(registry)
                    .parsePagination('nope', { schema: 'user', throwOnFailure: true }),
            ];

            for (const run of cases) {
                const { error, issues } = trace(run);

                expect(error).toBeInstanceOf(ParseError);
                expect(issues.length).toBeGreaterThan(0);
            }
        });
    });

    describe('validate hooks', () => {
        it('should report a rejected key', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema<User>({
                name: 'user',
                throwOnFailure: true,
                fields: { allowed: ['id', 'name'], validate: (key: string) => key !== 'name' },
            }));

            const parser = new SimpleParser(registry);
            const { issues } = trace(() => parser.parse({ fields: ['id', 'name'] }, { schema: 'user' }));

            expect(findIssue(issues, Parameter.FIELDS, ErrorCode.KEY_VALIDATE_REJECTED)?.path).toEqual(['name']);
        });

        it('should raise a rejected filter leaf under a throwing schema', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema<User>({
                name: 'user',
                throwOnFailure: true,
                filters: {
                    allowed: ['id', 'name'],
                    validate: (leaf) => (leaf.field === 'name' ? undefined : leaf),
                },
            }));

            const parser = new SimpleParser(registry);

            // symmetric with the fields/sorts/relations key validators, which
            // have raised KEY_VALIDATE_REJECTED all along
            expectRejected(
                () => parser.parse({ filters: { name: 'x' } }, { schema: 'user' }),
                { message: ErrorMessage.keyValidateRejected('name') },
            );
        });

        it('should honor a call-time policy override on a rejected filter leaf', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema<User>({
                name: 'user',
                filters: {
                    allowed: ['id', 'name'],
                    validate: (leaf) => (leaf.field === 'name' ? undefined : leaf),
                },
            }));

            const parser = new SimpleParser(registry);

            // the leaf validator is the one rejection a call-time override
            // must govern like any other
            expectRejected(
                () => parser.parse({ filters: { name: 'x' } }, { schema: 'user', throwOnFailure: true }),
                { message: ErrorMessage.keyValidateRejected('name') },
            );

            expect(() => parser.parse({ filters: { name: 'x' } }, { schema: 'user', throwOnFailure: false }))
                .not.toThrow();
        });

        it('should not raise a replaced filter leaf', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema<User>({
                name: 'user',
                throwOnFailure: true,
                filters: {
                    allowed: ['id', 'name'],
                    validate: (leaf) => (leaf.field === 'name' ? eq('id', '1') : leaf),
                },
            }));

            const parser = new SimpleParser(registry);
            const query = parser.parse({ filters: { name: 'x' } }, { schema: 'user' });

            expect(query.filters.value).toHaveLength(1);
        });
    });

    describe('relation gating', () => {
        it('should report what a rejected relation took with it', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema<User>({
                name: 'user',
                fields: { allowed: ['id'] },
                relations: {
                    allowed: ['items'],
                    validate: () => false,
                    throwOnFailure: true,
                },
                schemaMapping: { items: 'item' },
            }));
            registry.add(defineSchema({
                name: 'item',
                fields: { allowed: ['id'] },
            }));

            const parser = new SimpleParser(registry);
            const { error, issues } = trace(() => parser.parse({
                relations: ['items'],
                fields: { items: ['id'] },
            }, { schema: 'user' }));

            expect(error?.code).toBe(ErrorCode.INPUT_REJECTED);
            expect(findIssue(issues, Parameter.RELATIONS, ErrorCode.KEY_VALIDATE_REJECTED)?.path)
                .toEqual(['items']);
        });

        it('should honor a call-time policy override on a standalone parse', () => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema<User>({
                name: 'user',
                filters: { allowed: ['id'] },
                relations: { allowed: ['items'], validate: () => false },
                schemaMapping: { items: 'item' },
            }));
            registry.add(defineSchema({ name: 'item', filters: { allowed: ['id'] } }));

            const parser = new SimpleParser(registry);

            // `throwOnFailure ?? schema.relations.throwOnFailure ?? false` is
            // what the query pass applies; a single-parameter parse authorizes
            // relations under the same rule
            expectRejected(
                () => parser.parseFilters({ 'items.id': '1' }, { schema: 'user', throwOnFailure: true }),
                { message: ErrorMessage.keyValidateRejected('items') },
            );

            expect(parser.parseFilters({ 'items.id': '1' }, { schema: 'user' }).value)
                .toHaveLength(0);
        });

        it('should locate an unusable value inside a nested relation object absolutely', () => {
            const parser = new SimpleParser(buildRegistry(true));

            for (const input of [
                { filters: { items: { id: '' } } },
                { filters: { 'items.id': '' } },
            ]) {
                const { issues } = trace(() => parser.parse(input, { schema: 'user' }));

                const issue = findIssue(issues, Parameter.FILTERS, ErrorCode.KEY_VALUE_INVALID);

                expect(issue?.path).toEqual(['items', 'id']);
                expect(issue?.message).toBe(ErrorMessage.keyValueInvalid('items.id'));
            }
        });
    });

    describe('consequences of a rejected relation', () => {
        /**
         * relations reject `items`; the client's own keys are all fine once the
         * relation's dependents are pruned, so the only rejection the trace may
         * carry is the relation's.
         */
        const buildIndexedRegistry = (options: {
            relationsThrowOnFailure: boolean,
            fieldsThrowOnFailure?: boolean,
            filtersValidate?: (leaf: any) => any,
        }) => {
            const registry = new SchemaRegistry();

            registry.add(defineSchema<any>({
                name: 'user',
                fields: { allowed: ['id'], throwOnFailure: options.fieldsThrowOnFailure },
                filters: {
                    allowed: ['id', 'name'],
                    indexed: true,
                    validate: options.filtersValidate,
                },
                sorts: {
                    allowed: ['id', 'name'],
                    indexed: true,
                    throwOnFailure: true,
                },
                relations: {
                    allowed: ['items'],
                    validate: () => false,
                    throwOnFailure: options.relationsThrowOnFailure,
                },
                indexes: [['id']],
                schemaMapping: { items: 'item' },
            }));
            registry.add(defineSchema({
                name: 'item',
                filters: { allowed: ['id', 'title'] },
                sorts: { allowed: ['id', 'title'] },
            }));

            return registry;
        };

        it('should not report the keys a rejected relation took as index violations', async () => {
            const parser = new SimpleParser(buildIndexedRegistry({ relationsThrowOnFailure: true }));
            const input = {
                filters: { 'items.title': 'x' },
                sorts: ['items.title', 'id'],
            };

            for (const { issues } of [
                trace(() => parser.parse(input, { schema: 'user' })),
                await traceAsync(() => parser.parseAsync(input, { schema: 'user' })),
            ]) {
                expect(flattenIssueItems([...issues]).map((issue) => [extractIssueParameter(issue), issue.code]))
                    .toEqual([[Parameter.RELATIONS, ErrorCode.KEY_VALIDATE_REJECTED]]);
            }
        });

        it('should prune a relation dropped under its own policy even when another parameter failed', () => {
            const parser = new SimpleParser(buildIndexedRegistry({
                relationsThrowOnFailure: false,
                fieldsThrowOnFailure: true,
            }));

            // alone, the sort is fine: `items` is dropped, the sort prunes to `id`
            expect(parser.parse({ sorts: ['items.title', 'id'] }, { schema: 'user' }).sorts.value
                .map((sort) => sort.name)).toEqual(['id']);

            // a fields rejection must not turn that into a sorts index violation
            const { issues } = trace(() => parser.parse({
                fields: ['secret'],
                sorts: ['items.title', 'id'],
            }, { schema: 'user' }));

            expect(flattenIssueItems([...issues]).map((issue) => [extractIssueParameter(issue), issue.code]))
                .toEqual([[Parameter.FIELDS, ErrorCode.KEY_NOT_ALLOWED]]);
        });

        it('should raise the relation rejection, not a preserved-condition refusal found while pruning', () => {
            const parser = new SimpleParser(buildIndexedRegistry({
                relationsThrowOnFailure: true,
                // a preserved condition over the rejected relation: pruning
                // would refuse it (SCHEMA_PRESERVED_CONDITION_PRUNED)
                filtersValidate: (leaf) => (leaf.field === 'items.title' ? preserve(leaf) : leaf),
            }));

            // unpruned, the tree is a preserved condition the index policy
            // cannot serve, and refusing THAT would raise a SchemaError with an
            // empty trace in place of the client rejection
            const { error, issues } = trace(() => parser.parse({ filters: { 'items.title': 'x' } }, { schema: 'user' }));

            expect(isParseError(error)).toBe(true);
            expect(error?.code).toBe(ErrorCode.INPUT_REJECTED);
            expect(flattenIssueItems([...issues]).map((issue) => [extractIssueParameter(issue), issue.code]))
                .toEqual([[Parameter.RELATIONS, ErrorCode.KEY_VALIDATE_REJECTED]]);
        });

        it('should suppress the refusal on a standalone filters parse too', () => {
            const parser = new SimpleParser(buildIndexedRegistry({
                relationsThrowOnFailure: true,
                filtersValidate: (leaf) => (leaf.field === 'items.title' ? preserve(leaf) : leaf),
            }));

            const { error, issues } = trace(() => parser.parseFilters({ 'items.title': 'x' }, { schema: 'user' }));

            expect(isParseError(error)).toBe(true);
            expect(error?.code).toBe(ErrorCode.INPUT_REJECTED);
            expect(flattenIssueItems([...issues]).map((issue) => [extractIssueParameter(issue), issue.code]))
                .toEqual([[Parameter.RELATIONS, ErrorCode.KEY_VALIDATE_REJECTED]]);
        });
    });
});
