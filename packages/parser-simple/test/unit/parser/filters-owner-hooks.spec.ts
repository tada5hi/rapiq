/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    SchemaRegistry,
    and,
    defineSchema,
    eq,
} from '@rapiq/core';
import type { IFilter } from '@rapiq/core';
import { SimpleParser } from '../../../src';

/**
 * Each filter leaf is judged by the filters validate hook of the schema
 * that owns its field, under the field relative to that schema. The
 * simple dialect has no elemMatch, so only dotted and key-value keys
 * reach a hook here.
 */
function setup(realmHook?: (leaf: IFilter) => unknown) {
    const seen : string[] = [];
    const hook = (schema: string) => (leaf: IFilter) => {
        seen.push(`${schema}:${leaf.field}`);

        return leaf.field === 'secret' ? undefined : leaf;
    };

    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        schemaMapping: { realm: 'realm' },
        relations: { allowed: ['realm', 'attributes'], keyValue: ['attributes'] },
        filters: { validate: hook('user') },
    }));
    registry.add(defineSchema({
        name: 'realm',
        filters: { validate: (realmHook ?? hook('realm')) as (leaf: IFilter) => IFilter | undefined },
    }));

    const parser = new SimpleParser(registry);
    const parse = (filters: Record<string, string>) => parser.parse(
        { filters },
        { schema: 'user', parameters: ['filters'] },
    ).filters;
    const parseAsync = async (filters: Record<string, string>) => (await parser.parseAsync(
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

        expect(parse({ 'realm.secret': 'x' }).value).toEqual([]);
        expect((await parseAsync({ 'realm.secret': 'x' })).value).toEqual([]);
        expect(seen).toEqual(['realm:secret', 'realm:secret']);
    });

    it('should re-prefix a replacement to the position of the leaf', () => {
        const { parse } = setup((leaf) => and(leaf, eq('tenant', 't1')));

        expect(parse({ 'realm.name': 'x' })).toEqual(and(and(eq('realm.name', 'x'), eq('realm.tenant', 't1'))));
    });

    it('should judge a key-value key by the root hook under the full name', () => {
        const { seen, parse } = setup();

        parse({ 'attributes.theme': 'dark' });

        expect(seen).toEqual(['user:attributes.theme']);
    });
});
