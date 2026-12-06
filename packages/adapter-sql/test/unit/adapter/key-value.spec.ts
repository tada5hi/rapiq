/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Aggregates,
    ErrorCode,
    Field,
    Fields,
    Groups,
    Query,
    and,
    defineQuery,
    eq,
    inArray,
    isBaseError,
} from '@rapiq/core';
import type { KeyTableResolverOptions } from '../../../src';
import { Adapter, keyTableResolver, pg } from '../../../src';
import { columnGroup, countAggregate } from '../../data/grouped';

const table : KeyTableResolverOptions = {
    table: 'user_attributes',
    foreignKey: 'user_id',
    condition: eq('kind', 'internal'),
    keys: ['clientId', 'tokenUrl'],
    decode: (row) => row.value,
    encode: (v) => (typeof v === 'string' || typeof v === 'number' ?
        { value: String(v), condition: eq('value_type', typeof v) } :
        undefined),
};

function createAdapter() {
    return new Adapter({
        ...pg,
        rootAlias: 'user',
        keyResolvers: { user: [table].map((item) => keyTableResolver(item)) },
        schema: 'user',
    });
}

function expectAdapterError(fn: () => unknown, code: string, feature?: string, path?: string[]) : { issues?: unknown[] } {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(isBaseError(error)).toBe(true);
    expect((error as { code?: string }).code).toEqual(code);

    if (feature) {
        expect((error as { feature?: string }).feature).toEqual(feature);
    }

    // a key the request named: traced, so it is answered with a 400.
    if (path) {
        expect((error as { issues?: unknown[] }).issues).toEqual([
            expect.objectContaining({ code, path }),
        ]);
    }

    return error as { issues?: unknown[] };
}

const rows = [
    {
        user_id: 1, 
        kind: 'internal', 
        name: 'clientId', 
        value: 'a',
    },
    {
        user_id: 2, 
        kind: 'internal', 
        name: 'clientId', 
        value: 'b',
    },
];

describe('src/adapter/module.ts (key-value tables)', () => {
    it('loads a served field next to its columns', () => {
        const output = createAdapter().execute(defineQuery({ fields: ['id', 'clientId'] }));

        expect(output.columns).toEqual(['"user"."id"']);
        expect(output.loads).toHaveLength(1);
        expect(output.loads![0]!.names).toEqual(['clientId']);

        const records = [{ id: 1 }, { id: 3 }];

        output.loads![0]!.merge(records, rows);

        expect(records).toEqual([
            { id: 1, clientId: 'a' },
            { id: 3, clientId: null },
        ]);
    });

    it('selects only the reference for a served-only fieldset and drops it after the merge', () => {
        const output = createAdapter().execute(defineQuery({ fields: ['clientId'] }));

        expect(output.columns).toEqual(['"user"."id"']);

        const records = [{ id: 1 }, { id: 2 }];

        output.loads![0]!.merge(records, rows);

        expect(records).toEqual([{ clientId: 'a' }, { clientId: 'b' }]);
    });

    it('appends the reference to a sparse fieldset and drops it after the merge', () => {
        const output = createAdapter().execute(defineQuery({ fields: ['name', 'clientId'] }));

        expect(output.columns).toEqual(['"user"."name"', '"user"."id"']);

        const records = [{ id: 1, name: 'x' }];

        output.loads![0]!.merge(records, rows);

        expect(records).toEqual([{ name: 'x', clientId: 'a' }]);
    });

    it('loads every served name without a fieldset', () => {
        const output = createAdapter().execute(defineQuery({}));

        expect(output.columns).toEqual([]);
        expect(output.loads![0]!.names).toEqual(['clientId', 'tokenUrl']);

        const records = [{ id: 1, name: 'x' }];

        output.loads![0]!.merge(records, rows);

        expect(records).toEqual([{
            id: 1, 
            name: 'x', 
            clientId: 'a', 
            tokenUrl: null,
        }]);
    });

    it('loads nothing for a column-only fieldset', () => {
        const output = createAdapter().execute(defineQuery({ fields: ['name'] }));

        expect(output.columns).toEqual(['"user"."name"']);
        expect(output.loads).toEqual([]);
    });

    it('loads nothing when every served name is excluded', () => {
        const output = createAdapter().execute(defineQuery({ fields: ['-clientId', '-tokenUrl'] }));

        expect(output.columns).toEqual([]);
        expect(output.loads).toEqual([]);
    });

    it('builds the load statement', () => {
        const output = createAdapter().execute(defineQuery({ fields: ['id', 'clientId'] }));

        expect(output.loads![0]!.build!([1, 2])).toEqual({
            sql: 'select * from "user_attributes" where "user_id" in ($1, $2) and "kind" = $3 and "name" in ($4)',
            params: [1, 2, 'internal', 'clientId'],
        });
    });

    it('subtracts excluded keys of a whole-prefix read at the mount, never in the load', () => {
        const adapter = new Adapter({
            ...pg,
            rootAlias: 'user',
            keyResolvers: {
                user: [keyTableResolver({
                    ...table,
                    keys: undefined,
                    prefix: 'attributes',
                })],
            },
            schema: 'user',
        });
        const output = adapter.execute(new Query({ fields: new Fields([new Field('attributes'), new Field('attributes.clientSecret', '-')]) }));

        expect(output.loads![0]!.names).toBeUndefined();
        // `not in` under a case-insensitive collation would also drop a
        // `CLIENTSECRET` row, which the mount keeps.
        expect(output.loads![0]!.build!([1])).toEqual({
            sql: 'select * from "user_attributes" where "user_id" in ($1) and "kind" = $2',
            params: [1, 'internal'],
        });

        const records : Record<string, any>[] = [{ id: 1 }];

        output.loads![0]!.merge(records, [
            {
                user_id: 1, 
                name: 'clientSecret', 
                value: 's', 
            },
            {
                user_id: 1, 
                name: 'CLIENTSECRET', 
                value: 'S', 
            },
        ]);

        // `id` was appended for the load only.
        expect(records).toEqual([{ attributes: { CLIENTSECRET: 'S' } }]);
    });

    it('builds a load statement matching nothing for no parent ids', () => {
        const output = createAdapter().execute(defineQuery({ fields: ['id', 'clientId'] }));

        expect(output.loads![0]!.build!([])).toEqual({
            sql: 'select * from "user_attributes" where 1 = 0',
            params: [],
        });
    });

    it('has no loads without key-value tables', () => {
        const output = new Adapter({ ...pg, rootAlias: 'user' })
            .execute(defineQuery({ fields: ['id', 'clientId'] }));

        expect(output).not.toHaveProperty('loads');
        expect(output.columns).toEqual(['"user"."id"', '"user"."clientId"']);
    });

    it('refuses a sort on a served key, traced at the key', () => {
        expectAdapterError(
            () => createAdapter().execute(defineQuery({ sorts: ['clientId'] })),
            ErrorCode.FEATURE_UNSUPPORTED,
            'sorts:key-resolver',
            ['clientId'],
        );

        // the sub-adapter refuses it on its own too, through the key
        // resolvers of the last read.
        const adapter = createAdapter();

        adapter.execute(defineQuery({ fields: ['name'] }));

        expectAdapterError(
            () => adapter.sorts.add('clientId', 'ASC'),
            ErrorCode.FEATURE_UNSUPPORTED,
            'sorts:key-resolver',
            ['clientId'],
        );
    });

    it('refuses a field condition reading a served key, untraced', () => {
        const query = new Query({ fields: new Fields([new Field('name', undefined, eq('clientId', 'x'))]) });

        // the condition comes from the server's fields hook: a server
        // configuration fault (500), not a client error.
        const error = expectAdapterError(
            () => createAdapter().execute(query),
            ErrorCode.FEATURE_UNSUPPORTED,
            'fields:condition-key-resolver',
        );

        expect(error.issues).toEqual([]);
    });

    it('refuses a field condition reading a served key that is also selected', () => {
        const query = new Query({
            fields: new Fields([
                new Field('name', undefined, eq('clientId', 'x')),
                new Field('clientId'),
            ]),
        });

        expectAdapterError(
            () => createAdapter().execute(query),
            ErrorCode.FEATURE_UNSUPPORTED,
            'fields:condition-key-resolver',
        );
    });

    it('keeps a condition on a served field with column operands', () => {
        const query = new Query({ fields: new Fields([new Field('clientId', undefined, eq('name', 'x'))]) });
        const output = createAdapter().execute(query);

        expect(output.columns).toEqual(['"user"."name"', '"user"."id"']);
        expect(output.loads![0]!.names).toEqual(['clientId']);
    });

    it('refuses a group on a served key', () => {
        const query = new Query({ groups: new Groups([columnGroup('clientId')]) });

        expectAdapterError(
            () => createAdapter().executeGrouped(query),
            ErrorCode.FEATURE_UNSUPPORTED,
            'groups:key-resolver',
            ['clientId'],
        );
    });

    it('refuses an aggregate on a served key', () => {
        const query = new Query({
            groups: new Groups([columnGroup('name')]),
            aggregates: new Aggregates([countAggregate('clientId')]),
        });

        expectAdapterError(
            () => createAdapter().executeGrouped(query),
            ErrorCode.FEATURE_UNSUPPORTED,
            'aggregates:key-resolver',
            ['clientId'],
        );
    });

    it('renders a served filter in a grouped query as exists', () => {
        const query = new Query({
            groups: new Groups([columnGroup('name')]),
            filters: defineQuery({ filters: eq('clientId', 'a') }).filters,
        });

        const output = createAdapter().executeGrouped(query);

        expect(output.where).toContain('exists (select 1 from "user_attributes" "user_kv1"');
        expect(output.params).toEqual(['internal', 'clientId', 'a', 'string']);
    });

    it('finds the parent of a record after another load dropped the appended key', () => {
        const adapter = new Adapter({
            ...pg,
            rootAlias: 'user',
            keyResolvers: {
                user: [table, {
                    ...table,
                    table: 'user_settings',
                    where: undefined,
                    keys: ['theme'],
                }].map((item) => keyTableResolver(item)),
            },
            schema: 'user',
        });
        const output = adapter.execute(defineQuery({ fields: ['clientId', 'theme'] }));

        expect(output.columns).toEqual(['"user"."id"']);
        expect(output.loads).toHaveLength(2);

        const records = [{ id: 1 }];

        output.loads![0]!.merge(records, rows);
        output.loads![1]!.merge(records, [{
            user_id: 1, 
            name: 'theme', 
            value: 'dark', 
        }]);

        expect(records).toEqual([{ clientId: 'a', theme: 'dark' }]);
    });

    it('reads the parent ids of every load of the documented loop off the stripped records', () => {
        const adapter = new Adapter({
            ...pg,
            rootAlias: 'user',
            keyResolvers: {
                user: [table, {
                    ...table,
                    table: 'user_settings',
                    where: undefined,
                    keys: ['theme'],
                }].map((item) => keyTableResolver(item)),
            },
            schema: 'user',
        });
        const output = adapter.execute(defineQuery({ fields: ['clientId', 'theme'] }));

        const store : Record<string, Record<string, unknown>[]> = {
            user_attributes: rows,
            user_settings: [{
                user_id: 1, 
                name: 'theme', 
                value: 'dark', 
            }],
        };
        const run = ({ sql, params }: { sql: string, params: unknown[] }) => {
            const name = /from "(\w+)"/.exec(sql)![1]!;

            return store[name]!.filter((row) => params.includes(row.user_id));
        };

        const records : Record<string, unknown>[] = [{ id: 1 }, { id: 2 }];

        for (const load of output.loads ?? []) {
            const result = run(load.build!(load.referenceIds(records)));

            load.merge(records, result);
        }

        expect(records).toEqual([
            { clientId: 'a', theme: 'dark' },
            { clientId: 'b', theme: null },
        ]);
    });

    it('drops the appended reference after every merge, in any order', () => {
        const adapter = new Adapter({
            ...pg,
            rootAlias: 'user',
            keyResolvers: {
                user: [table, {
                    ...table,
                    table: 'user_settings',
                    where: undefined,
                    keys: ['theme'],
                }].map((item) => keyTableResolver(item)),
            },
            schema: 'user',
        });
        const output = adapter.execute(defineQuery({ fields: ['clientId', 'theme'] }));
        const records : Record<string, unknown>[] = [{ id: 1 }];

        output.loads![1]!.merge(records, [{
            user_id: 1, 
            name: 'theme', 
            value: 'dark', 
        }]);

        expect(records).toEqual([{ theme: 'dark' }]);
        // the next load still reads the parent ids.
        expect(output.loads![0]!.referenceIds(records)).toEqual([1]);

        output.loads![0]!.merge(records, rows);

        expect(records).toEqual([{ clientId: 'a', theme: 'dark' }]);
    });

    it('renders a null descriptor equality as is null in the load', () => {
        const adapter = new Adapter({
            ...pg,
            rootAlias: 'user',
            keyResolvers: { user: [{ ...table, condition: and(eq('kind', 'internal'), eq('deleted_at', null)) }].map((item) => keyTableResolver(item)) },
            schema: 'user',
        });
        const output = adapter.execute(defineQuery({ fields: ['id', 'clientId'] }));

        expect(output.loads![0]!.build!([1])).toEqual({
            sql: 'select * from "user_attributes" where "user_id" in ($1) ' +
                'and ("kind" = $2 and "deleted_at" is null) and "name" in ($3)',
            params: [1, 'internal', 'clientId'],
        });
    });

    it('renders the descriptor and operand conditions case-sensitively under the default fold policy', () => {
        const output = createAdapter().execute(defineQuery({
            fields: ['id', 'clientId'],
            filters: eq('clientId', 'a'),
        }));

        expect(output.where).toEqual(
            'exists (select 1 from "user_attributes" "user_kv1" ' +
            'where "user_kv1"."user_id" = "user"."id" ' +
            'and "user_kv1"."kind" = $1 ' +
            'and "user_kv1"."name" = $2 ' +
            'and (lower("user_kv1"."value") = lower($3) and "user_kv1"."value_type" = $4))',
        );
        expect(output.where).not.toContain('lower("user_kv1"."kind")');

        const load = output.loads![0]!.build!([1]);

        expect(load.sql).toEqual('select * from "user_attributes" where "user_id" in ($1) and "kind" = $2 and "name" in ($3)');
        expect(load.sql).not.toContain('lower(');
    });

    it('renders an in descriptor condition in the load and the filter alike', () => {
        const adapter = new Adapter({
            ...pg,
            rootAlias: 'user',
            keyResolvers: { user: [{ ...table, condition: inArray('kind', ['internal', 'system']) }].map((item) => keyTableResolver(item)) },
            schema: 'user',
        });
        const output = adapter.execute(
            defineQuery({ fields: ['id', 'clientId'], filters: eq('clientId', 1) }),
            { caseSensitive: true },
        );

        expect(output.loads![0]!.build!([7])).toEqual({
            sql: 'select * from "user_attributes" where "user_id" in ($1) and "kind" in($2, $3) and "name" in ($4)',
            params: [7, 'internal', 'system', 'clientId'],
        });

        expect(output.where).toEqual(
            'exists (select 1 from "user_attributes" "user_kv1" ' +
            'where "user_kv1"."user_id" = "user"."id" ' +
            'and "user_kv1"."kind" in($1, $2) ' +
            'and "user_kv1"."name" = $3 ' +
            'and ("user_kv1"."value" = $4 and "user_kv1"."value_type" = $5))',
        );
        expect(output.params).toEqual(['internal', 'system', 'clientId', '1', 'number']);
    });

    it('resolves descriptor condition fields against the side table, never a served key', () => {
        // `clientId` names a column of the side table here, so it must
        // not turn into a nested key-value `exists`.
        const adapter = new Adapter({
            ...pg,
            rootAlias: 'user',
            keyResolvers: { user: [{ ...table, condition: eq('clientId', null) }].map((item) => keyTableResolver(item)) },
            schema: 'user',
        });
        const output = adapter.execute(defineQuery({ filters: eq('tokenUrl', null) }));

        expect(output.where).toEqual(
            'not exists (select 1 from "user_attributes" "user_kv1" ' +
            'where "user_kv1"."user_id" = "user"."id" ' +
            'and "user_kv1"."clientId" is null ' +
            'and "user_kv1"."name" = $1 ' +
            'and "user_kv1"."value" is not null)',
        );
    });

    it('reflects only the latest query in its loads', () => {
        const adapter = createAdapter();

        adapter.execute(defineQuery({ fields: ['clientId'] }));

        const output = adapter.execute(defineQuery({ fields: ['tokenUrl'] }));

        expect(output.loads).toHaveLength(1);
        expect(output.loads![0]!.names).toEqual(['tokenUrl']);
    });
});
