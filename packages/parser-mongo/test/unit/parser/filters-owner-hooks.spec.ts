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
    elemMatch,
    eq,
} from '@rapiq/core';
import type { IFilter } from '@rapiq/core';
import { MongoParser } from '../../../src';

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

    const parser = new MongoParser(registry);
    const parse = (filters: unknown) => parser.parse({ filters }, { schema: 'user', parameters: ['filters'] }).filters;
    const parseAsync = async (filters: unknown) => (await parser.parseAsync(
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

    it('should judge an elemMatch interior leaf by the related schema hook', () => {
        const { seen, parse } = setup();

        expect(parse({ realm: { $elemMatch: { secret: 'x' } } }).value).toEqual([]);
        expect(seen).toEqual(['realm:secret']);
    });

    it('should re-prefix a replacement to the position of the leaf', () => {
        const { parse } = setup((leaf) => and(leaf, eq('tenant', 't1')));

        expect(parse({ 'realm.name': 'x' })).toEqual(and(and(eq('realm.name', 'x'), eq('realm.tenant', 't1'))));
        expect(parse({ realm: { $elemMatch: { name: 'x' } } }))
            .toEqual(and(elemMatch('realm', and(eq('name', 'x'), eq('tenant', 't1')))));
    });

    it('should judge an array column element under the column-prefixed path', () => {
        const { seen, parse } = setup();

        expect(parse({ tags: { $elemMatch: { secret: 'x' } } }).value).toEqual([]);
        expect(seen).toEqual(['user:tags.secret']);
    });

    it('should judge a key-value key by the root hook under the full name', () => {
        const { seen, parse } = setup();

        parse({ 'attributes.theme': 'dark' });

        expect(seen).toEqual(['user:attributes.theme']);
    });
});
