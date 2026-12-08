/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IField } from '@rapiq/core';
import {
    Field,
    FieldOperator,
    Fields,
    ITSELF,
    Query,
    SchemaRegistry,
    and,
    defineSchema,
    eq,
    not,
    or,
    startsWith,
} from '@rapiq/core';
import { SimpleFieldsParser, SimpleParser } from '@rapiq/parser-simple';
import {
    applyFieldConditions,
    applyQuery,
    compileFieldConditions,
    compileFields,
} from '../../src';

const records = [
    {
        id: 1,
        name: 'first',
        kind: 'public',
        secret: 'visible',
    },
    {
        id: 2,
        name: 'second',
        kind: 'private',
        secret: 'hidden',
    },
];

describe('field conditions', () => {
    it('should omit a conditioned field on a failing record and keep it on a passing one', () => {
        const projector = compileFields(new Fields([
            new Field('id'),
            new Field('secret', undefined, eq('kind', 'public')),
        ]));

        expect(projector(records[0] as any)).toEqual({ id: 1, secret: 'visible' });
        expect(projector(records[1] as any)).toEqual({ id: 2 });
    });

    it('should evaluate a condition against a property the selection drops', () => {
        // the condition runs before the projection, so its own field
        // does not need to be part of the selection.
        const projector = compileFields(new Fields([
            new Field('secret', undefined, eq('kind', 'public')),
        ]));

        expect(projector(records[0] as any)).toEqual({ secret: 'visible' });
        expect(projector(records[1] as any)).toEqual({});
    });

    it('should leave fields without a condition untouched', () => {
        const projector = compileFields(new Fields([
            new Field('id'),
            new Field('name'),
            new Field('secret', undefined, eq('kind', 'public')),
        ]));

        expect(projector(records[1] as any)).toEqual({ id: 2, name: 'second' });
    });

    it('should return the record by reference when no field has a condition', () => {
        const projector = compileFields(new Fields([
            new Field('name', FieldOperator.EXCLUDE),
        ]));

        expect(projector(records[0] as any)).toBe(records[0]);
    });

    it('should honour a condition without any pick', () => {
        const projector = compileFields(new Fields([
            new Field('secret', FieldOperator.EXCLUDE, eq('kind', 'public')),
        ]));

        expect(projector(records[0] as any)).toBe(records[0]);
        expect(projector(records[1] as any)).toEqual({
            id: 2,
            name: 'second',
            kind: 'private',
        });
    });

    it('should support compound field conditions', () => {
        const projector = compileFields(new Fields([
            new Field('secret', undefined, and(eq('kind', 'public'), eq('name', 'first'))),
        ]));

        expect(projector(records[0] as any)).toEqual({ secret: 'visible' });
        expect(projector({ ...records[0], name: 'other' } as any)).toEqual({});
    });

    it('should honour the condition of a raw IField', () => {
        // plain IField objects, not Field instances
        const fields = new Fields([
            { name: 'id' },
            { name: 'secret', condition: eq('kind', 'public') },
        ] as IField[]);

        expect(applyFieldConditions(fields, records)).toEqual([
            {
                id: 1,
                name: 'first',
                kind: 'public',
                secret: 'visible',
            },
            {
                id: 2,
                name: 'second',
                kind: 'private',
            },
        ]);
        expect(compileFields(fields)(records[1]!)).toEqual({ id: 2 });
    });

    it('should never remove a record', () => {
        const query = new Query({
            fields: new Fields([
                new Field('id'),
                new Field('secret', undefined, eq('kind', 'public')),
            ]),
        });

        const output = applyQuery(query, records);

        expect(output.total).toEqual(2);
        expect(output.data).toEqual([
            { id: 1, secret: 'visible' },
            { id: 2 },
        ]);
    });
});

describe('field conditions (relation paths)', () => {
    const user = {
        id: 1,
        realm: {
            id: 5,
            kind: 'private',
            secret: 'realm-secret',
        },
        items: [
            {
                id: 10,
                kind: 'public',
                secret: 'first-secret',
            },
            {
                id: 20,
                kind: 'private',
                secret: 'second-secret',
            },
        ],
    };

    it('should evaluate a condition against the related record', () => {
        // the condition's field names are relative to the record the
        // conditioned property is read from, not to the query root.
        const projector = compileFields(new Fields([
            new Field('id'),
            new Field('realm.id'),
            new Field('realm.secret', undefined, eq('kind', 'public')),
        ]));

        expect(projector(user as any)).toEqual({ id: 1, realm: { id: 5 } });

        const passing = { ...user, realm: { ...user.realm, kind: 'public' } };

        expect(projector(passing as any)).toEqual({
            id: 1,
            realm: { id: 5, secret: 'realm-secret' },
        });
    });

    it('should judge every element of a to-many relation on its own', () => {
        const projector = compileFields(new Fields([
            new Field('items.id'),
            new Field('items.secret', undefined, eq('kind', 'public')),
        ]));

        expect(projector(user as any)).toEqual({
            items: [
                { id: 10, secret: 'first-secret' },
                { id: 20 },
            ],
        });
    });

    it('should redact inside a narrowed included relation (#847)', () => {
        // the conditioned `items.secret` is a direct pick, so the include narrows
        // to the fieldset (#847); the condition reads its operand from the raw
        // record before the projection applies.
        const projector = compileFields(new Fields([
            new Field('id'),
            new Field('items.secret', undefined, eq('kind', 'public')),
        ]), { relations: ['items'] });

        expect(projector(user as any)).toEqual({
            id: 1,
            items: [
                { secret: 'first-secret' },
                {},
            ],
        });
    });
});

describe('applyFieldConditions', () => {
    const fields = new Fields([
        new Field('id'),
        new Field('secret', undefined, eq('kind', 'public')),
    ]);

    it('should match the projector for every record', () => {
        const projector = compileFieldConditions(fields);

        expect(applyFieldConditions(fields, records)).toEqual([
            {
                id: 1,
                name: 'first',
                kind: 'public',
                secret: 'visible',
            },
            {
                id: 2,
                name: 'second',
                kind: 'private',
            },
        ]);

        expect(applyFieldConditions(fields, records)).toEqual(
            records.map(projector),
        );
    });

    it('should agree with the fields projector on conditioned key survival', () => {
        const project = compileFields(fields);

        const redacted = applyFieldConditions(fields, records);

        for (const [i, record] of records.entries()) {
            expect(Object.hasOwn(redacted[i] as any, 'secret')).toEqual(
                Object.hasOwn(project(record as any) as any, 'secret'),
            );
        }
    });

    it('should conjoin the conditions of two nodes of one field', () => {
        const output = applyFieldConditions(new Fields([
            new Field('id'),
            new Field('secret', undefined, eq('kind', 'public')),
            new Field('secret', undefined, eq('id', 2)),
        ]), records);

        expect(output.map((record) => Object.hasOwn(record, 'secret'))).toEqual([false, false]);
    });

    it('should not project, only redact', () => {
        // the SQL backends project the columns themselves; the helper
        // only strips the values a condition hides.
        const [first] = applyFieldConditions(fields, records);

        expect(first).toEqual(records[0]);
    });

    it('should never mutate the input', () => {
        const input = records.map((record) => ({ ...record }));
        const output = applyFieldConditions(fields, input);

        expect(input[1]).toHaveProperty('secret');
        expect(output[1]).not.toHaveProperty('secret');
        expect(output).not.toBe(input);
    });

    it('should pass through untouched records by reference', () => {
        const output = applyFieldConditions(fields, records);

        expect(output[0]).toBe(records[0]);
        expect(output[1]).not.toBe(records[1]);
    });

    it('should copy the array when no field has a condition', () => {
        const output = applyFieldConditions(new Fields([new Field('id')]), records);

        expect(output).toEqual(records);
        expect(output).not.toBe(records);
        expect(output[0]).toBe(records[0]);
    });

    it('should redact relation paths on fetched rows', () => {
        const relationFields = new Fields([
            new Field('items.secret', undefined, and(eq('kind', 'public'))),
        ]);

        const rows = [
            {
                id: 1,
                items: [
                    {
                        id: 10,
                        kind: 'public',
                        secret: 'a',
                    },
                    {
                        id: 20,
                        kind: 'private',
                        secret: 'b',
                    },
                ],
            },
        ];

        expect(applyFieldConditions(relationFields, rows)).toEqual([
            {
                id: 1,
                items: [
                    {
                        id: 10,
                        kind: 'public',
                        secret: 'a',
                    },
                    { id: 20, kind: 'private' },
                ],
            },
        ]);
    });

    it('should keep a parent-level deletion when a nested condition also redacts', () => {
        // regression: the children pass descended via the INPUT, so a deeper
        // redaction resurrected a property this level's own condition had removed.
        const fields = new Fields([
            new Field('client', undefined, eq('visible', true)),
            new Field('client.secret', undefined, eq('admin', true)),
        ]);

        const rows = [
            {
                id: 1,
                visible: false,
                client: {
                    secret: 'top',
                    admin: false,
                },
            },
            {
                id: 2,
                visible: false,
                client: {
                    secret: 'top',
                    admin: true,
                },
            },
        ];

        expect(applyFieldConditions(fields, rows)).toEqual([
            { id: 1, visible: false },
            { id: 2, visible: false },
        ]);
    });

    it('should preserve the prototype of a redacted row', () => {
        class UserEntity {
            id : number;

            email : string;

            role : string;

            constructor(id: number, email: string, role: string) {
                this.id = id;
                this.email = email;
                this.role = role;
            }

            get display() {
                return `#${this.id}`;
            }
        }

        const fields = new Fields([
            new Field('email', undefined, eq('role', 'admin')),
        ]);

        const [redacted] = applyFieldConditions(fields, [
            new UserEntity(1, 'a@b.c', 'user'),
        ]);

        expect(redacted).toBeInstanceOf(UserEntity);
        expect(redacted).not.toHaveProperty('email');
        expect((redacted as UserEntity).display).toEqual('#1');
    });
});

describe('internal fields', () => {
    // #1105: a required column the fields policy keeps from the client
    const internal = (name: string) => new Field(name, undefined, undefined, undefined, true);

    it('should remove an internal field from every row', () => {
        const fields = new Fields([new Field('id'), internal('kind')]);

        expect(applyFieldConditions(fields, records)).toEqual([
            {
                id: 1, 
                name: 'first', 
                secret: 'visible', 
            },
            {
                id: 2, 
                name: 'second', 
                secret: 'hidden', 
            },
        ]);
        expect(applyQuery(new Query({ fields }), records).data).toEqual([{ id: 1 }, { id: 2 }]);
    });

    it('should let an internal field still drive a field condition', () => {
        const fields = new Fields([
            new Field('id'),
            new Field('secret', undefined, eq('kind', 'public')),
            internal('kind'),
        ]);

        expect(applyQuery(new Query({ fields }), records).data).toEqual([
            { id: 1, secret: 'visible' },
            { id: 2 },
        ]);
    });

    it('should serve the required columns a parse adds', () => {
        const schema = defineSchema({
            fields: {
                allowed: ['id', 'name', 'secret'],
                required: ['kind', 'secret'],
                validate: (name: string) => (name === 'secret' ? eq('kind', 'public') : true),
            },
        });
        const fields = new SimpleFieldsParser().parse(['name'], { schema });

        // `kind` is fetched for the condition but never shown, `secret`
        // follows its condition
        expect(applyQuery(new Query({ fields }), records).data).toEqual([
            { name: 'first', secret: 'visible' },
            { name: 'second' },
        ]);
    });

    it('should fetch the required columns of a level holding only relation fields', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema<Record<string, any>>({
            name: 'user',
            fields: { required: ['realmId'] },
            relations: { allowed: ['realm'] },
        }));
        registry.add(defineSchema<Record<string, any>>({
            name: 'realm',
            fields: {
                allowed: ['name'],
                required: ['ownerId'],
            },
        }));

        const query = new SimpleParser(registry).parse({ fields: ['realm.name'], relations: ['realm'] }, { schema: 'user' });
        const user = {
            id: 1,
            realmId: 5,
            realm: {
                id: 5,
                name: 'master',
                ownerId: 7,
            },
        };

        expect(applyQuery(query, [user]).data).toEqual([{ realmId: 5, realm: { name: 'master' } }]);
    });

    it('should remove an internal field of a relation', () => {
        const user = { id: 1, realm: { id: 5, ownerId: 7 } };

        expect(applyFieldConditions(new Fields([new Field('id'), internal('realm.ownerId')]), [user]))
            .toEqual([{ id: 1, realm: { id: 5 } }]);
    });
});

describe('name suffix conditions of whole-prefix reads', () => {
    const users = [
        {
            id: 1,
            attributes: {
                department: 'sales',
                salary: '100',
                'app.theme': 'dark',
                App: 'x',
            },
        },
        { id: 2, attributes: null },
        { id: 3, user: { attributes: { department: 'hr', salary: '90' } } },
    ];

    const nameSuffixCondition = or(startsWith(ITSELF, 'app.'), and(not(eq(ITSELF, 'salary')), not(eq(ITSELF, 'app'))));

    it('should keep only the keys of the map the name suffix condition passes, case-sensitively', () => {
        const output = applyFieldConditions(new Fields([new Field('id'), new Field('attributes', undefined, undefined, nameSuffixCondition)]), users);

        expect(output[0]).toEqual({
            id: 1,
            attributes: {
                department: 'sales', 
                'app.theme': 'dark', 
                App: 'x', 
            }, 
        });
        expect(output[1]).toBe(users[1]);
        expect(users[0]!.attributes).toHaveProperty('salary');
    });

    it('should conjoin the name suffix conditions of two reads of one map', () => {
        const output = applyFieldConditions(new Fields([
            new Field('id'),
            new Field('attributes', undefined, undefined, not(eq(ITSELF, 'salary'))),
            new Field('attributes', undefined, undefined, not(eq(ITSELF, 'app.theme'))),
        ]), users);

        expect(output[0]).toEqual({ id: 1, attributes: { department: 'sales', App: 'x' } });

        const { data } = applyQuery(new Query({
            fields: new Fields([
                new Field('id'),
                new Field('attributes', undefined, undefined, not(eq(ITSELF, 'salary'))),
                new Field('attributes', undefined, undefined, not(eq(ITSELF, 'app.theme'))),
            ]),
        }), users.slice(0, 1));

        expect(data).toEqual([{ id: 1, attributes: { department: 'sales', App: 'x' } }]);
    });

    it('should apply the name suffix condition of a read below a relation', () => {
        const output = applyFieldConditions(new Fields([new Field('user.attributes', undefined, undefined, not(eq(ITSELF, 'salary')))]), users);

        expect(output[2]).toEqual({ id: 3, user: { attributes: { department: 'hr' } } });
    });

    it('should apply the name suffix condition while projecting', () => {
        const { data } = applyQuery(new Query({ fields: new Fields([new Field('id'), new Field('attributes', undefined, undefined, not(eq(ITSELF, 'salary')))]) }), users.slice(0, 1));

        expect(data).toEqual([{
            id: 1,
            attributes: {
                department: 'sales', 
                'app.theme': 'dark', 
                App: 'x', 
            }, 
        }]);
    });
});
