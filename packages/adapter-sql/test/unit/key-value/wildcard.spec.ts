/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    ErrorCode,
    Field,
    Fields,
    ITSELF,
    Query,
    Relation,
    Relations,
    Sort,
    Sorts,
    defineQuery,
    eq,
    not,
    or,
    regex,
    startsWith,
} from '@rapiq/core';
import type { ObjectLiteral } from '@rapiq/core';
import {
    Adapter,
    keyTableResolver,
    pg,
    sqlite,
} from '../../../src';
import { createSchemaRegistry } from './utils';

const attributes = keyTableResolver({
    table: 'user_attributes',
    foreignKey: 'user_id',
    prefix: 'attributes',
});

// the attributes of a user role and of its user.
function createAdapter() {
    return new Adapter({
        ...pg,
        rootAlias: 'user_role',
        keyResolvers: { user_role: [attributes], user: [attributes] },
        schema: 'user_role',
        registry: createSchemaRegistry(),
    });
}

function expectFeature(fn: () => unknown, feature: string) : AdapterError {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(error).toBeInstanceOf(AdapterError);
    expect((error as AdapterError).feature).toEqual(feature);

    return error as AdapterError;
}

const rows = [
    {
        user_id: 1,
        name: 'department',
        value: 'sales',
    },
    {
        user_id: 1,
        name: 'app.theme',
        value: 'dark',
    },
];

describe('src/adapter/key-value (wildcard keys)', () => {
    it('reads a dotted key at the root, never split at its last dot', () => {
        const output = createAdapter().execute(defineQuery({ filters: eq('attributes.app.theme', 'dark') }));

        expect(output.where).toEqual(
            'exists (select 1 from "user_attributes" "user_role_kv1" ' +
            'where "user_role_kv1"."user_id" = "user_role"."id" ' +
            'and "user_role_kv1"."name" = $1 ' +
            'and lower("user_role_kv1"."value") = lower($2))',
        );
        expect(output.params).toEqual(['app.theme', 'dark']);
        expect(output.relations).toEqual([]);
    });

    it('reads a dotted key of a joined relation', () => {
        const output = createAdapter().execute(defineQuery({ filters: eq('user.attributes.app.theme', 'dark') }));

        expect(output.where).toContain('"r4_user_kv1"."user_id" = "r4_user"."id"');
        expect(output.params).toEqual(['app.theme', 'dark']);
        expect(output.relations).toEqual(['user']);
    });

    it('keeps an unclaimed dotted key of a relation a column of that relation', () => {
        const output = createAdapter().execute(defineQuery({ filters: eq('role.attributes.x', 'y') }));

        expect(output.where).toEqual('lower("r4_role_10_attributes"."x") = lower($1)');
    });

    it('loads every key of a whole-prefix read and mounts the map', () => {
        const output = createAdapter().execute(new Query({ fields: new Fields([new Field('id'), new Field('attributes')]) }));

        expect(output.columns).toEqual(['"user_role"."id"']);
        expect(output.loads).toHaveLength(1);
        expect(output.loads![0]!.names).toBeUndefined();
        expect(output.loads![0]!.build!([1])).toEqual({
            sql: 'select * from "user_attributes" where "user_id" in ($1)',
            params: [1],
        });

        const records : ObjectLiteral[] = [{ id: 1 }, { id: 2 }];

        output.loads![0]!.merge(records, rows);

        expect(records).toEqual([
            { id: 1, attributes: { department: 'sales', 'app.theme': 'dark' } },
            { id: 2, attributes: {} },
        ]);
    });

    it('never narrows the load of a whole-prefix read by its name suffix condition', () => {
        const nameSuffixCondition = or(startsWith(ITSELF, 'app.'), not(eq(ITSELF, 'salary')));
        const output = createAdapter().execute(new Query({ fields: new Fields([new Field('id'), new Field('attributes', undefined, undefined, nameSuffixCondition)]) }));

        // under a case-insensitive collation or LIKE, a negation would
        // drop a case variant the post-fetch pass keeps.
        expect(output.loads![0]!.build!([1])).toEqual({
            sql: 'select * from "user_attributes" where "user_id" in ($1)',
            params: [1],
        });
    });

    it('mounts every loaded key, leaving the name suffix condition to the post-fetch pass', () => {
        const output = createAdapter().execute(new Query({ fields: new Fields([new Field('id'), new Field('attributes', undefined, undefined, not(eq(ITSELF, 'app.theme')))]) }));
        const records : Record<string, any>[] = [{ id: 1 }];

        // a collation may have kept a row the condition fails.
        output.loads![0]!.merge(records, rows);

        expect(records).toEqual([{ id: 1, attributes: { department: 'sales', 'app.theme': 'dark' } }]);
    });

    it('accepts a name suffix condition the dialect cannot render: it is never rendered', () => {
        const adapter = new Adapter({
            ...sqlite,
            rootAlias: 'user',
            keyResolvers: { user: [attributes] },
            schema: 'user',
        });
        const output = adapter.execute(new Query({ fields: new Fields([new Field('id'), new Field('attributes', undefined, undefined, regex(ITSELF, '^app'))]) }));

        expect(output.loads![0]!.build!([1])).toEqual({
            sql: 'select * from `user_attributes` where `user_id` in (?)',
            params: [1],
        });
    });

    it('loads the named keys of a joined relation and narrows it', () => {
        const output = createAdapter().execute(new Query({
            relations: new Relations([new Relation('user')]),
            fields: new Fields([new Field('user.attributes.department')]),
        }));

        expect(output.columns).toEqual(['"r4_user"."id"']);
        expect(output.loads!.map((load) => [load.path, load.names])).toEqual([['user', ['department']]]);
    });

    it('never loads a prefix for a read without a fieldset', () => {
        const output = createAdapter().execute(new Query({ relations: new Relations([new Relation('user')]) }));

        expect(output.loads).toEqual([]);
    });

    it('refuses a filter on the prefix itself, traced at the key', () => {
        // the whole map is no single row; the request named the key.
        const error = expectFeature(
            () => createAdapter().execute(defineQuery({ filters: eq('attributes', 'x') })),
            'filters:key-resolver-prefix',
        );

        expect(error.issues).toEqual([expect.objectContaining({
            code: ErrorCode.FEATURE_UNSUPPORTED,
            path: ['attributes'],
            meta: { parameter: 'filters' },
        })]);
    });

    it('refuses a sort by a wildcard key and a field condition reading one', () => {
        expectFeature(
            () => createAdapter().execute(new Query({ sorts: new Sorts([new Sort('attributes.app.theme', 'ASC')]) })),
            'sorts:key-resolver',
        );

        expectFeature(
            () => createAdapter().execute(new Query({ fields: new Fields([new Field('attributes.app.theme', undefined, eq('attributes.department', 'x'))]) })),
            'fields:condition-key-resolver',
        );
    });
});
