/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    eq,
    isBaseError,
    planCondition,
} from '@rapiq/core';
import type { ConditionPlan, ObjectLiteral } from '@rapiq/core';
import {
    Adapter,
    FiltersAdapter,
    RelationsAdapter,
    keyTableResolver,
    pg,
} from '../../../src';
import type { KeyTableResolverOptions, SqlKeyContext } from '../../../src';

const options : KeyTableResolverOptions = {
    table: 'user_attributes',
    foreignKey: 'user_id',
    condition: eq('kind', 'internal'),
    keys: ['clientId', 'tokenUrl'],
};

function createContext() : SqlKeyContext {
    return new FiltersAdapter(new RelationsAdapter({ join: () => true }), { ...pg, rootAlias: 'user' }).keyContext();
}

function expectFeature(fn: () => unknown, feature: string) {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(isBaseError(error)).toBe(true);
    expect((error as AdapterError).feature).toEqual(feature);
}

describe('src/adapter/key-value', () => {
    it('claims its keys on the paths it serves', () => {
        const resolver = keyTableResolver({ ...options, paths: ['', 'user'] });
        const context = createContext();

        expect(resolver.has({ scope: '', name: 'clientId' }, context)).toBe(true);
        expect(resolver.has({ scope: 'user', name: 'tokenUrl' }, context)).toBe(true);
        expect(resolver.has({ scope: 'role', name: 'clientId' }, context)).toBe(false);
        expect(resolver.has({ scope: '', name: 'name' }, context)).toBe(false);
    });

    it('claims a wildcard prefix and every key below it', () => {
        const resolver = keyTableResolver({
            ...options,
            keys: undefined,
            prefix: 'attributes',
        });
        const context = createContext();

        expect(resolver.has({ scope: '', name: 'attributes' }, context)).toBe(true);
        expect(resolver.has({ scope: '', name: 'attributes.app.theme' }, context)).toBe(true);
        expect(resolver.has({ scope: '', name: 'clientId' }, context)).toBe(false);
    });

    it('renders the row restriction of a load on the table columns', () => {
        const resolver = keyTableResolver(options);
        const [load] = resolver.planLoads({ keys: [{ scope: '', name: 'clientId' }], scopes: [] }, createContext());

        expect(load!.reference).toEqual('id');
        expect(load!.build([1, 2])).toEqual({
            sql: 'select * from "user_attributes" where "user_id" in ($1, $2) and "kind" = $3 and "name" in ($4)',
            params: [1, 2, 'internal', 'clientId'],
        });
    });

    it('excludes keys only on a read of every row', () => {
        const resolver = keyTableResolver({
            ...options,
            keys: undefined,
            prefix: 'attributes',
        });
        const [load] = resolver.planLoads({
            keys: [
                { scope: '', name: 'attributes' },
                {
                    scope: '',
                    name: 'attributes.tokenUrl',
                    excluded: true,
                },
            ],
            scopes: [],
        }, createContext());

        expect(load!.names).toBeUndefined();
        // the mount subtracts the excluded name; the load never narrows
        // by a negation.
        expect(load!.build([1])).toEqual({
            sql: 'select * from "user_attributes" where "user_id" in ($1) and "kind" = $2',
            params: [1, 'internal'],
        });

        const records : ObjectLiteral[] = [{ id: 1 }];

        resolver.mount(records, {
            load: load!,
            rows: [
                {
                    user_id: 1,
                    name: 'clientId',
                    value: 'a',
                },
                {
                    user_id: 1,
                    name: 'tokenUrl',
                    value: 'secret',
                },
            ],
            referenceOf: (record: ObjectLiteral) => record.id,
        });

        expect(records).toEqual([{ id: 1, attributes: { clientId: 'a' } }]);
    });

    it('mounts a load onto the records of its scope', () => {
        const resolver = keyTableResolver(options);
        const [load] = resolver.planLoads({ keys: [], scopes: [''] }, createContext());
        const records : ObjectLiteral[] = [{ id: 1 }];

        resolver.mount(records, {
            load: load!,
            rows: [{
                user_id: 1,
                name: 'clientId',
                value: 'a',
            }],
            referenceOf: (record: ObjectLiteral) => record.id,
        });

        expect(records).toEqual([{
            id: 1,
            clientId: 'a',
            tokenUrl: null,
        }]);
    });

    it('refuses a leaf it has no row form for, and a filter on the prefix itself', () => {
        const resolver = keyTableResolver(options);
        const plan = planCondition(eq('clientId', 'a')) as ConditionPlan;

        expect(() => resolver.filter(
            { scope: '', name: 'clientId' },
            {
                kind: 'mod',
                field: 'clientId',
                divisor: 2,
                remainder: 0,
            } as ConditionPlan,
            createContext(),
        )).toThrow(AdapterError);

        expectFeature(
            () => keyTableResolver({
                ...options,
                keys: undefined,
                prefix: 'attributes',
            })
                .filter({ scope: '', name: 'attributes' }, plan, createContext()),
            'filters:key-resolver-prefix',
        );
    });

    it('refuses two resolvers serving one key on one path at construction', () => {
        expectFeature(() => new Adapter({
            ...pg,
            rootAlias: 'user',
            keyResolvers: [keyTableResolver(options), keyTableResolver({
                ...options,
                table: 'other',
                keys: ['clientId'],
            })],
        }), 'key-value:overlap');

        expect(() => new Adapter({
            ...pg,
            rootAlias: 'user',
            keyResolvers: [keyTableResolver(options), keyTableResolver({ ...options, paths: ['user'] })],
        })).not.toThrow();
    });

    it('refuses both or neither of keys and prefix', () => {
        expectFeature(() => keyTableResolver({ ...options, prefix: 'attributes' }), 'key-value:keys-or-prefix');
    });
});
