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
    Groups,
    Query,
    Relation,
    Relations,
    and,
    elemMatch,
    eq,
} from '@rapiq/core';
import type { KeyTableResolverOptions } from '../../../src';
import { Adapter, keyTableResolver, pg } from '../../../src';
import { columnGroup } from '../../data/grouped';

function expectUnsupported(fn: () => unknown, feature: string) {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(error).toBeInstanceOf(AdapterError);
    expect((error as AdapterError).code).toEqual(ErrorCode.FEATURE_UNSUPPORTED);
    expect((error as { feature?: string }).feature).toEqual(feature);
}

function expectOperator(fn: () => unknown) {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(error).toBeInstanceOf(AdapterError);
    expect((error as AdapterError).code).toEqual(ErrorCode.OPERATOR_UNSUPPORTED);
}

function build(input: Partial<KeyTableResolverOptions> = {}, name = 'user_attributes'): KeyTableResolverOptions {
    return {
        table: name,
        ...(input.keys ? {} : { prefix: 'attributes' }),
        foreignKey: 'user_id',
        decode: (row) => row.value,
        encode: (operand) => ({ value: String(operand) }),
        ...input,
    };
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
    {
        user_id: 2,
        name: 'department',
        value: 'ops',
    },
];

function query(input: {
    relations?: string[],
    fields?: [string, string?][],
    filters?: Query['filters'],
}) : Query {
    return new Query({
        relations: new Relations((input.relations || []).map((name) => new Relation(name))),
        fields: new Fields((input.fields || []).map(([name, operator]) => new Field(name, operator))),
        filters: input.filters,
    });
}

function createAdapter(tables: KeyTableResolverOptions[] = [build()]) {
    return new Adapter({
        ...pg,
        rootAlias: 'user',
        keyResolvers: { user: tables.map((item) => keyTableResolver(item)) },
        schema: 'user',
    });
}

describe('src/adapter/key-value (prefix)', () => {
    describe('Adapter', () => {
        it('refuses an include of a served prefix or a key below it: neither is a relation', () => {
            for (const relation of ['attributes', 'attributes.x']) {
                expectUnsupported(() => createAdapter().execute(query({ relations: [relation, 'realm'] })), 'relations:key-resolver');
            }

            expect(createAdapter().execute(query({ relations: ['realm'], fields: [['attributes']] })).relations).toEqual(['realm']);
        });

        it('joins the relation when no mount serves it', () => {
            const output = createAdapter([build({ keys: ['clientId'] })]).execute(query({ relations: ['attributes'] }));

            expect(output.relations).toEqual(['attributes']);
        });

        it('renders a key-value filter as the key-value exists', () => {
            const output = createAdapter().execute(query({ filters: and(eq('attributes.department', 'sales')) }));

            expect(output.where).toEqual(
                'exists (select 1 from "user_attributes" "user_kv1" ' +
                'where "user_kv1"."user_id" = "user"."id" ' +
                'and "user_kv1"."name" = $1 ' +
                'and lower("user_kv1"."value") = lower($2))',
            );
            expect(output.params).toEqual(['department', 'sales']);
            expect(output.relations).toEqual([]);
        });

        it('renders one exists per key-value filter', () => {
            const output = createAdapter().execute(query({
                filters: and(
                    eq('attributes.department', 'sales'),
                    eq('attributes.app.theme', 'dark'),
                ),
            }));

            expect(output.where.match(/exists \(/g)).toHaveLength(2);
            expect(output.params).toEqual(['department', 'sales', 'app.theme', 'dark']);
        });

        it('loads every row for a whole-prefix read', () => {
            const output = createAdapter().execute(query({ fields: [['id'], ['attributes']] }));

            expect(output.columns).toEqual(['"user"."id"']);
            expect(output.loads).toHaveLength(1);
            expect(output.loads![0]!.names).toBeUndefined();

            const load = output.loads![0]!.build!([1, 2]);

            expect(load.sql).toEqual('select * from "user_attributes" where "user_id" in ($1, $2)');

            const records : Record<string, unknown>[] = [{ id: 1 }, { id: 3 }];

            output.loads![0]!.merge(records, rows);

            expect(records).toEqual([
                { id: 1, attributes: { department: 'sales', 'app.theme': 'dark' } },
                { id: 3, attributes: {} },
            ]);
        });

        it('subtracts an exclusion from a whole-prefix read', () => {
            const output = createAdapter().execute(query({ fields: [['id'], ['attributes'], ['attributes.department', '-']] }));

            const records : Record<string, unknown>[] = [{ id: 1 }];

            output.loads![0]!.merge(records, rows);

            expect(records).toEqual([{ id: 1, attributes: { 'app.theme': 'dark' } }]);
        });

        it('loads the requested keys only', () => {
            const output = createAdapter().execute(query({ fields: [['attributes.department']] }));

            // a claimed key is a field of the root: it narrows the root
            // columns, which then carry the reference for the load.
            expect(output.columns).toEqual(['"user"."id"']);
            expect(output.loads![0]!.names).toEqual(['department']);
            expect(output.loads![0]!.build!([1]).sql).toEqual(
                'select * from "user_attributes" where "user_id" in ($1) and "name" in ($2)',
            );

            const records : Record<string, unknown>[] = [{ id: 1 }];

            output.loads![0]!.merge(records, rows);

            // the appended reference is gone after the load.
            expect(records).toEqual([{ attributes: { department: 'sales' } }]);
        });

        it('loads a whole-prefix read next to sparse root columns and drops the appended reference', () => {
            const output = createAdapter().execute(query({ fields: [['name'], ['attributes']] }));

            expect(output.columns).toEqual(['"user"."name"', '"user"."id"']);
            expect(output.loads![0]!.names).toBeUndefined();

            const records : Record<string, unknown>[] = [{ id: 1, name: 'x' }];

            output.loads![0]!.merge(records, rows);

            expect(records).toEqual([{ name: 'x', attributes: { department: 'sales', 'app.theme': 'dark' } }]);
        });

        it('refuses an array operator on a claimed prefix in a hand-built query', () => {
            // the prefix is never joined, so its alias must not be
            // referenced by a rendered condition.
            expectOperator(() => createAdapter().execute(query({ filters: and(elemMatch('attributes', eq('name', 'x'))) })));
        });

        it('refuses to traverse a claimed name as a relation', () => {
            const adapter = createAdapter();

            // the sub-adapter reads keys through the resolvers of the last read.
            adapter.execute(query({ fields: [['name']] }));

            expectUnsupported(() => adapter.relations.add('attributes'), 'relations:key-resolver-join');
        });

        it('loads nothing for an exclusion-only key without the relation', () => {
            const output = createAdapter().execute(query({ fields: [['attributes.secret', '-']] }));

            expect(output.columns).toEqual([]);
            expect(output.loads).toEqual([]);
        });

        it('appends one reference for a flat key next to a whole-prefix read', () => {
            const output = createAdapter([build(), build({ keys: ['clientId'] }, 'user_settings')]).execute(query({ fields: [['name'], ['clientId'], ['attributes']] }));

            expect(output.columns).toEqual(['"user"."name"', '"user"."id"']);
            expect(output.loads).toHaveLength(2);
            expect(output.loads![0]!.names).toBeUndefined();
            expect(output.loads![1]!.names).toEqual(['clientId']);

            const records : Record<string, unknown>[] = [{ id: 1, name: 'x' }];

            output.loads![0]!.merge(records, rows);
            // every merge drops the reference; the next load still reads it.
            expect(records[0]).not.toHaveProperty('id');
            expect(output.loads![1]!.referenceIds(records)).toEqual([1]);
            output.loads![1]!.merge(records, [{
                user_id: 1, 
                name: 'clientId', 
                value: 'c', 
            }]);

            expect(records).toEqual([{
                name: 'x',
                clientId: 'c',
                attributes: { department: 'sales', 'app.theme': 'dark' },
            }]);
        });

        it('loads nothing for a prefix the fieldset does not read', () => {
            const output = createAdapter().execute(query({}));

            expect(output.loads).toEqual([]);
        });

        it('does not join a served relation in a grouped read', () => {
            const output = createAdapter().executeGrouped(new Query({
                groups: new Groups([columnGroup('name')]),
                filters: and(eq('attributes.department', 'sales')),
            }));

            expect(output.relations).toEqual([]);
            expect(output.where).toContain('exists (select 1 from "user_attributes" "user_kv1"');
        });
    });
});
