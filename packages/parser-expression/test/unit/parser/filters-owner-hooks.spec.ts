/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    SchemaRegistry,
    and,
    defineSchema,
    elemMatch,
    eq,
    isParseError,
    preserve,
} from '@rapiq/core';
import type { IFilter } from '@rapiq/core';
import { ExpressionParser } from '../../../src';

/**
 * Each filter leaf is judged by the filters validate hook of the schema
 * that owns its field, under the field relative to that schema.
 */
function setup(realmHook?: (leaf: IFilter) => unknown) {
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
        filters: { validate: (realmHook ?? hook('realm')) as (leaf: IFilter) => IFilter | undefined },
    }));

    const parser = new ExpressionParser(registry);
    const parse = (filters: string) => parser.parse({ filters }, { schema: 'user', parameters: ['filters'] }).filters;
    const parseAsync = async (filters: string) => (await parser.parseAsync(
        { filters },
        { schema: 'user', parameters: ['filters'] },
    )).filters;

    return {
        seen,
        parse,
        parseAsync,
    };
}

describe('filters validate hook: owner-schema dispatch', () => {
    it('should judge a dotted leaf by the related schema hook', async () => {
        const {
            seen,
            parse,
            parseAsync,
        } = setup();

        expect(parse("eq(realm.secret,'x')").value).toEqual([]);
        expect((await parseAsync("eq(realm.secret,'x')")).value).toEqual([]);
        expect(seen).toEqual(['realm:secret', 'realm:secret']);
    });

    it('should judge an elemMatch interior leaf by the related schema hook', () => {
        const { seen, parse } = setup();

        expect(parse("elemMatch(realm,eq(secret,'x'))").value).toEqual([]);
        expect(seen).toEqual(['realm:secret']);
    });

    it('should re-prefix a replacement to the position of the leaf', () => {
        const { parse } = setup((leaf) => and(leaf, eq('tenant', 't1')));

        expect(parse("eq(realm.name,'x')")).toEqual(and(eq('realm.name', 'x'), eq('realm.tenant', 't1')));
        expect(parse("elemMatch(realm,eq(name,'x'))"))
            .toEqual(and(elemMatch('realm', and(eq('name', 'x'), eq('tenant', 't1')))));
    });

    it('should judge an array column element under the column-prefixed path', () => {
        const { seen, parse } = setup();

        expect(parse("elemMatch(tags,eq(secret,'x'))").value).toEqual([]);
        expect(seen).toEqual(['user:tags.secret']);
    });

    it('should judge a key-value key by the root hook under the full name', () => {
        const { seen, parse } = setup();

        parse("eq(attributes.theme,'dark')");

        expect(seen).toEqual(['user:attributes.theme']);
    });
});

/**
 * A preserved residual an owner hook attached, under a relation the
 * relations hook rejects: the client leaf that brought it is refused.
 */
describe('owner residual under a rejected relation', () => {
    function build(root?: (leaf: IFilter) => unknown, realmResidual = true) {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({
            name: 'user',
            schemaMapping: { realm: 'realm' },
            relations: { validate: (name) => name !== 'realm' },
            ...(root ? { filters: { validate: root as (leaf: IFilter) => IFilter | undefined } } : {}),
        }));
        registry.add(defineSchema({
            name: 'realm',
            ...(realmResidual ? { filters: { validate: (leaf: IFilter) => and(leaf, preserve(eq('tenant', 't1'))) } } : {}),
        }));

        return new ExpressionParser(registry);
    }

    function codes(error: unknown) : string[] {
        const output : string[] = [];
        const walk = (input: unknown) => {
            if (!input || typeof input !== 'object') {
                return;
            }

            const { code, issues } = input as { code?: string, issues?: unknown[] };

            if (typeof code === 'string') {
                output.push(code);
            }

            for (const issue of issues ?? []) {
                walk(issue);
            }
        };

        walk(error);

        return output;
    }

    it('should refuse the leaf as a client error in drop and throw mode', async () => {
        const parser = build();

        for (const filters of ["eq(realm.name,'x')", "elemMatch(realm,eq(name,'x'))"]) {
            for (const throwOnFailure of [false, true]) {
                const options = { schema: 'user', throwOnFailure };

                for (const run of [
                    () => Promise.try(() => parser.parse({ filters }, options)),
                    () => parser.parseAsync({ filters }, options),
                ]) {
                    let thrown : unknown;

                    try {
                        await run();
                    } catch (error) {
                        thrown = error;
                    }

                    expect(isParseError(thrown), `${filters} ${throwOnFailure}`).toBe(true);
                    // a dropping policy refuses the leaf; a throwing one raises the
                    // relation rejection itself, once, without a second issue.
                    expect(codes(thrown)).toContain(throwOnFailure ?
                        ErrorCode.KEY_VALIDATE_REJECTED :
                        ErrorCode.KEY_PATH_NOT_ALLOWED);
                    expect(codes(thrown).filter((code) => code !== ErrorCode.INPUT_REJECTED)).toHaveLength(1);
                }
            }
        }
    });

    it('should keep the server contradiction for a root residual needing the relation', () => {
        const parser = build(
            (leaf: IFilter) => (leaf.field === 'name' ? and(leaf, preserve(eq('realm.id', 'r1'))) : leaf),
            false,
        );

        // the client traverses realm (rejected), the root residual needs it.
        expect(() => parser.parse({ filters: "and(eq(name,'x'),eq(realm.name,'y'))" }, { schema: 'user' }))
            .toThrowError(expect.objectContaining({ code: ErrorCode.SCHEMA_PRESERVED_CONDITION_PRUNED }));
    });
});

describe('filters validate hook: root hook', () => {
    function setupRoot(hook: (leaf: IFilter) => unknown) {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({
            name: 'user',
            schemaMapping: { realm: 'realm' },
            filters: { arrays: ['tags'], validate: hook as (leaf: IFilter) => IFilter | undefined },
        }));
        registry.add(defineSchema({ name: 'realm', filters: { validate: (leaf) => leaf } }));

        const parser = new ExpressionParser(registry);

        return (filters: string) => parser.parse({ filters }, { schema: 'user', parameters: ['filters'] }).filters;
    }

    it('should keep rejecting realm.secret by the root hook with the realm schema registered', () => {
        const parse = setupRoot((leaf) => (leaf.field === 'realm.secret' ? undefined : leaf));

        expect(parse("eq(realm.secret,'x')").value).toEqual([]);
        expect(parse("elemMatch(realm,eq(secret,'x'))").value).toEqual([]);
        expect(parse("eq(realm.name,'x')").value).toHaveLength(1);
    });

    it('should hoist a root residual out of a JSON array elemMatch instead of failing', () => {
        const parse = setupRoot((leaf) => and(leaf, preserve(eq('tenant_id', 't1'))));

        for (const input of ["elemMatch(tags,eq(label,'x'))", "elemMatch(tags,eq($this,'x'))"]) {
            const output = JSON.stringify(parse(input));

            expect(output).toContain('"tenant_id"');
            expect(output).not.toContain('tags.tenant_id');
        }
    });
});
