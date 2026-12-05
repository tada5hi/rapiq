/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Field,
    FieldOperator,
    Fields,
    Query,
    Relation,
    Relations,
    eq,
    exists,
} from '@rapiq/core';
import { createAdapterOptions } from '../data';
import { DrizzleAdapter } from '../../src';

function build(fields: string[] = [], relations: string[] = []) {
    const adapter = new DrizzleAdapter(createAdapterOptions());

    const { config } = adapter.execute(new Query({
        fields: new Fields(fields.map((field) => {
            if (field.startsWith('-')) {
                return new Field(field.substring(1), FieldOperator.EXCLUDE);
            }

            return new Field(field);
        })),
        relations: new Relations(relations.map((relation) => new Relation(relation))),
    }));

    return config;
}

describe('src/adapter/fields.ts', () => {
    it('should emit nothing without fields or relations', () => {
        expect(build()).toEqual({});
    });

    it('should project picked fields with columns', () => {
        expect(build(['id', 'first_name'])).toEqual({ columns: { id: true, first_name: true } });
    });

    it('should project a column whose name carries brackets literally', () => {
        expect(build(['metric[0]', 'realm.tag[1]'])).toEqual({ columns: { 'metric[0]': true }, with: { realm: { columns: { 'tag[1]': true } } } });
    });

    it('should drop excluded fields from the pick set', () => {
        // an excluded field is simply not projected, as on every other
        // rapiq backend.
        expect(build(['id', '-email'])).toEqual({ columns: { id: true } });
    });

    it('should hydrate relations with `with`', () => {
        expect(build([], ['realm'])).toEqual({ with: { realm: true } });
    });

    it('should hydrate sibling relations', () => {
        expect(build([], ['realm', 'items'])).toEqual({ with: { realm: true, items: true } });
    });

    it('should nest a dotted relation path', () => {
        expect(build([], ['items.realm'])).toEqual({ with: { items: { with: { realm: true } } } });
    });

    it('should keep columns and with orthogonal', () => {
        expect(build(['id'], ['realm'])).toEqual({
            columns: { id: true },
            with: { realm: true },
        });
    });

    it('should narrow an included relation to its direct field picks (#847)', () => {
        // revised projection contract (#847), shared with
        // @rapiq/adapter-memory and @rapiq/adapter-typeorm: a per-relation
        // fieldset governs the projection of an included relation; only a
        // pick-free include hydrates whole.
        expect(build(['id', 'realm.name'], ['realm'])).toEqual({
            columns: { id: true },
            with: { realm: { columns: { name: true } } },
        });
    });

    it('should keep an included relation whole when only a deeper relation is picked (#847)', () => {
        // a pick belongs to the relation that owns the column:
        // `items.realm.id` narrows `items.realm`, never the traversed
        // prefix `items`.
        expect(build(['id', 'items.realm.id'], ['items'])).toEqual({
            columns: { id: true },
            with: { items: { with: { realm: { columns: { id: true } } } } },
        });
    });

    it('should project a relation sparsely when it is not included', () => {
        expect(build(['id', 'realm.name'])).toEqual({
            columns: { id: true },
            with: { realm: { columns: { name: true } } },
        });
    });

    it('should keep deeper relations of a wholly hydrated one', () => {
        expect(build(['id'], ['items', 'items.realm'])).toEqual({
            columns: { id: true },
            with: { items: { with: { realm: true } } },
        });
    });

    it('should narrow the root to no scalars when only relation columns are picked', () => {
        // `columns: {}` deselects every root scalar: the drizzle form
        // of the sparse root `select` the prisma adapter emits.
        expect(build(['realm.name'])).toEqual({
            columns: {},
            with: { realm: { columns: { name: true } } },
        });
    });

    it('should narrow a relation traversed only to reach a deeper one', () => {
        expect(build(['items.realm.id'])).toEqual({
            columns: {},
            with: { items: { columns: {}, with: { realm: { columns: { id: true } } } } },
        });
    });

    const buildConditioned = (fields: Field[], relations: string[] = []) => {
        const adapter = new DrizzleAdapter(createAdapterOptions());

        const { config } = adapter.execute(new Query({
            fields: new Fields(fields),
            relations: new Relations(relations.map((relation) => new Relation(relation))),
        }));

        return config;
    };

    it('should force-project the operand a field condition reads (#830)', () => {
        // the condition is applied post-fetch (applyFieldConditions); a
        // missing operand would over-redact an eq condition and let a
        // negated condition disclose.
        expect(buildConditioned([
            new Field('id'),
            new Field('email', undefined, eq('age', 60)),
        ])).toEqual({
            columns: {
                id: true,
                email: true,
                age: true,
            },
        });
    });

    it('should keep a forced operand selected under a narrowed include (#847)', () => {
        // the `realm.id` pick narrows the include; the condition operand
        // `realm.name` rides along without widening the narrowing back
        // up.
        expect(buildConditioned([
            new Field('id'),
            new Field('realm.id'),
            new Field('email', undefined, eq('realm.name', 'master')),
        ], ['realm'])).toEqual({
            columns: { id: true, email: true },
            with: { realm: { columns: { id: true, name: true } } },
        });
    });

    it('should hydrate a relation-valued condition operand through `with`, not `columns`', () => {
        // a presence condition like exists('realm') reads the relation
        // itself; `columns: { realm: true }` is not a drizzle column
        // key, so the operand hydrates instead.
        expect(buildConditioned([
            new Field('id'),
            new Field('email', undefined, exists('realm')),
        ])).toEqual({
            columns: { id: true, email: true },
            with: { realm: true },
        });
    });

    it('should leave a pick-free whole include covering its operands (#830/#847)', () => {
        // no direct pick: the include hydrates whole, which already
        // fetches the operand — the forced entry must not narrow the
        // relation.
        expect(buildConditioned([
            new Field('id'),
            new Field('email', undefined, eq('realm.name', 'master')),
        ], ['realm'])).toEqual({
            columns: { id: true, email: true },
            with: { realm: true },
        });
    });
});
