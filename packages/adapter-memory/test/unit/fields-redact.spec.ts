/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Field,
    Fields,
    ITSELF,
    eq,
    not,
} from '@rapiq/core';
import { applyFieldConditions, redactFieldConditions } from '../../src';

const internal = (name: string) => new Field(name, undefined, undefined, undefined, true);

function build() {
    return [
        {
            id: 1,
            kind: 'public',
            secret: 'a',
            client: { secret: 'top', admin: false },
            items: [{
                id: 10, 
                kind: 'public', 
                secret: 'x', 
            }, {
                id: 20, 
                kind: 'private', 
                secret: 'y', 
            }],
            attributes: { 'app.theme': 'dark', 'app.salary': 1 },
        },
        {
            id: 2,
            kind: 'private',
            secret: 'b',
            client: { secret: 'top', admin: true },
            items: [],
            attributes: { 'app.theme': 'light' },
        },
    ];
}

// #1105: the in-place pass the adapters' complete() runs on fetched rows
describe('redactFieldConditions', () => {
    const cases : [string, Fields][] = [
        ['a root condition', new Fields([new Field('id'), new Field('secret', undefined, eq('kind', 'public'))])],
        ['a relation condition', new Fields([new Field('items.secret', undefined, eq('kind', 'public'))])],
        ['nested conditions', new Fields([
            new Field('client', undefined, eq('kind', 'private')),
            new Field('client.secret', undefined, eq('admin', true)),
        ])],
        ['internal fields', new Fields([new Field('id'), internal('kind'), internal('items.secret')])],
        ['a name suffix condition', new Fields([new Field('attributes', undefined, undefined, not(eq(ITSELF, 'app.salary')))])],
    ];

    it.each(cases)('should remove what applyFieldConditions omits: %s', (_, fields) => {
        const rows = build();

        redactFieldConditions(fields, rows);

        expect(rows).toEqual(applyFieldConditions(fields, build()));
    });

    it('should keep the records and their prototypes', () => {
        class UserEntity {
            constructor(public id: number, public role: string, public email: string) {}
        }

        const rows = [new UserEntity(1, 'user', 'a@b.c'), new UserEntity(2, 'admin', 'd@e.f')];
        const [first, second] = rows;

        redactFieldConditions(new Fields([new Field('email', undefined, eq('role', 'admin')), internal('role')]), rows);

        expect(rows[0]).toBe(first);
        expect(rows[1]).toBe(second);
        expect(rows[0]).toBeInstanceOf(UserEntity);
        expect(rows).toEqual([{ id: 1 }, { id: 2, email: 'd@e.f' }]);
    });

    it('should judge every verdict on the untouched rows', () => {
        // `secret` is visible where `kind` is not private; `kind` itself is
        // internal. Removing `kind` first would flip the negated verdict.
        const rows = build();

        redactFieldConditions(new Fields([
            new Field('secret', undefined, not(eq('kind', 'private'))),
            internal('kind'),
        ]), rows);

        expect(rows.map((row) => [row.id, 'secret' in row, 'kind' in row])).toEqual([[1, true, false], [2, false, false]]);
    });

    it('should give an object two rows share the same verdict', () => {
        const realm = {
            id: 5,
            owner: 'u1',
            secret: 's',
            open: true,
        };
        const rows = [{ id: 1, realm }, { id: 2, realm }];

        redactFieldConditions(new Fields([
            new Field('realm.secret', undefined, eq('open', true)),
            internal('realm.owner'),
        ]), rows);

        expect(rows[0]!.realm).toBe(rows[1]!.realm);
        expect(realm).toEqual({
            id: 5, 
            secret: 's', 
            open: true, 
        });
    });

    it('should remove an internal field from every element of a to-many relation', () => {
        const rows = build();

        redactFieldConditions(new Fields([new Field('id'), internal('items.secret')]), rows);

        expect(rows[0]!.items).toEqual([{ id: 10, kind: 'public' }, { id: 20, kind: 'private' }]);
    });
});
