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
} from '@rapiq/core';
import { compileFields } from '../../src';

const user = {
    id: 1,
    name: 'Peter',
    email: 'peter@example.com',
    realm: {
        id: 5, 
        name: 'master', 
        secret: 'hidden', 
    },
    items: [
        {
            id: 10, 
            title: 'first', 
            price: 2, 
        },
        {
            id: 20, 
            title: 'second', 
            price: 3, 
        },
    ],
};

describe('fields projection', () => {
    it('should return the identity for empty fields', () => {
        const projector = compileFields(new Fields());

        expect(projector(user)).toBe(user);
    });

    it('should pick selected root fields', () => {
        const projector = compileFields(new Fields([
            new Field('id'),
            new Field('name'),
        ]));

        expect(projector(user)).toEqual({ id: 1, name: 'Peter' });
    });

    it('should keep include-flagged fields and drop exclude-flagged entries', () => {
        const projector = compileFields(new Fields([
            new Field('id'),
            new Field('email', FieldOperator.INCLUDE),
            new Field('name', FieldOperator.EXCLUDE),
        ]));

        expect(projector(user)).toEqual({ id: 1, email: 'peter@example.com' });
    });

    it('should return the identity when only excludes remain', () => {
        // subtract-from-default is resolved at parse time
        // (Fields.execute); the projector never subtracts.
        const projector = compileFields(new Fields([
            new Field('email', FieldOperator.EXCLUDE),
        ]));

        expect(projector(user)).toBe(user);
    });

    it('should project relation-path fields through arrays', () => {
        const projector = compileFields(new Fields([
            new Field('id'),
            new Field('items.title'),
        ]));

        expect(projector(user)).toEqual({
            id: 1,
            items: [{ title: 'first' }, { title: 'second' }],
        });
    });

    it('should project nested to-one paths', () => {
        const projector = compileFields(new Fields([
            new Field('realm.name'),
        ]));

        expect(projector(user)).toEqual({ realm: { name: 'master' } });
    });

    it('should omit absent picked properties', () => {
        const projector = compileFields(new Fields([
            new Field('id'),
            new Field('missing'),
        ]));

        expect(projector(user)).toEqual({ id: 1 });
    });

    it('should keep whole subtrees for included relations', () => {
        const projector = compileFields(new Fields([
            new Field('id'),
        ]), { relations: ['items'] });

        const output = projector(user);

        expect(output).toEqual({ id: 1, items: user.items });
        expect(output.items).toBe(user.items);
    });

    it('should narrow an included relation to its direct field picks (#847)', () => {
        // revised projection contract (#847): a per-relation fieldset governs
        // the projection of an included relation; only a pick-free include
        // keeps the whole subtree.
        const projector = compileFields(new Fields([
            new Field('id'),
            new Field('realm.name'),
        ]), { relations: ['realm'] });

        expect(projector(user)).toEqual({ id: 1, realm: { name: 'master' } });
    });

    it('should keep an included relation whole when only a deeper relation is picked (#847)', () => {
        // a pick belongs to the relation that owns the column: `items.realm.id`
        // narrows `items.realm`, never the traversed prefix `items`.
        const input = {
            id: 1,
            name: 'Peter',
            items: [
                {
                    id: 10,
                    title: 'first',
                    realm: { id: 7, name: 'master' },
                },
            ],
        };

        const projector = compileFields(new Fields([
            new Field('id'),
            new Field('items.realm.id'),
        ]), { relations: ['items'] });

        expect(projector(input)).toEqual({
            id: 1,
            items: [
                {
                    id: 10,
                    title: 'first',
                    realm: { id: 7 },
                },
            ],
        });
    });

    it('should widen the traversed prefixes of a nested include (#847)', () => {
        // `relations: ['items.realm']` includes `items` too: both stay whole
        // without direct picks.
        const projector = compileFields(new Fields([
            new Field('id'),
        ]), { relations: ['items.realm'] });

        expect(projector(user)).toEqual({ id: 1, items: user.items });
    });

    it('should let a whole-property pick win over a refinement', () => {
        const projector = compileFields(new Fields([
            new Field('realm'),
            new Field('realm.name'),
        ]));

        expect(projector(user)).toEqual({ realm: user.realm });
    });

    it('should pick a property whose name carries brackets literally', () => {
        const projector = compileFields(new Fields([
            new Field('metric[0]'),
            new Field('realm.tag[1]'),
        ]));

        expect(projector({
            'metric[0]': 1,
            metric: [2],
            realm: { 'tag[1]': 'x', tag: ['y', 'z'] },
        } as any)).toEqual({ 'metric[0]': 1, realm: { 'tag[1]': 'x' } });
    });

    it('should pass through non-object inputs', () => {
        const projector = compileFields(new Fields([
            new Field('id'),
        ]));

        expect(projector(null as any)).toBeNull();
    });

    it('should preserve null relation values under a refinement pick', () => {
        const projector = compileFields(new Fields([
            new Field('realm.name'),
        ]));

        expect(projector({ realm: null } as any)).toEqual({ realm: null });
    });

    it('should not leak scalar values through a refinement pick', () => {
        const projector = compileFields(new Fields([
            new Field('realm.name'),
        ]));

        expect(projector({ realm: 'scalar' } as any)).toEqual({});

        const arrayProjector = compileFields(new Fields([
            new Field('items.title'),
        ]));

        expect(arrayProjector({ items: ['s1'] } as any)).toEqual({ items: [] });
    });
});
