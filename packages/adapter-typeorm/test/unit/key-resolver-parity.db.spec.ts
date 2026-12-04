/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IQuery, ObjectLiteral } from '@rapiq/core';
import { hasFieldConditions } from '@rapiq/core';
import { applyFieldConditions, applyQuery, keyRowsResolver } from '@rapiq/adapter-memory';
import type { DataSource, DataSourceOptions } from 'typeorm';
import { TypeormAdapter, keyTableResolver } from '../../src';
import {
    ParityItem,
    ParityRealm,
    ParityUser,
    ParityUserAttribute,
    ParityUserSetting,
} from '../data/entity/parity';
import { createDataSource, createDataSourceOptions } from '../data/factory';
import type { KeyResolverParityCase } from '../../../adapter-memory/test/data/key-resolver-parity';
import {
    buildKeyResolverParityQuery,
    buildKeyResolverParityRecords,
    keyResolverParityCases,
    keyResolverParityData,
    keyResolverParityPaths,
    keyResolverParitySettingsCondition,
    projectKeyResolverParityRecords,
} from '../../../adapter-memory/test/data/key-resolver-parity';

/**
 * A relation an include narrows to a fieldset keeps its primary key in
 * typeorm, so the relation object hydrates reliably (the documented
 * include projection of the typeorm adapter): drop the `id` of the
 * records of a relation path whose direct picks leave it out, which the
 * other backends never select.
 */
function dropRelationKeys(records: ObjectLiteral[], parityCase: KeyResolverParityCase) : ObjectLiteral[] {
    const fields = (parityCase.input.fields || []).filter((name) => !name.startsWith('-'));
    const narrowed = (path: string) => fields.some((name) => name.startsWith(`${path}.`) && !name.substring(path.length + 1).includes('.')) &&
        !fields.includes(`${path}.id`);

    const walk = (value: unknown, path: string) : void => {
        if (Array.isArray(value)) {
            value.forEach((element) => walk(element, path));

            return;
        }

        if (value === null || typeof value !== 'object') {
            return;
        }

        const record = value as ObjectLiteral;

        if (path && narrowed(path)) {
            delete record.id;
        }

        for (const [key, child] of Object.entries(record)) {
            if (child !== null && typeof child === 'object') {
                walk(child, path ? `${path}.${key}` : key);
            }
        }
    };

    walk(records, '');

    return records;
}

/**
 * Sort the elements of every to-many relation by `id`: the query orders
 * the root records only, and an engine returns the rows of a joined
 * to-many relation in any order (postgres and mysql do).
 */
function sortRelationElements(records: ObjectLiteral[]) : ObjectLiteral[] {
    const walk = (value: unknown) : void => {
        if (Array.isArray(value)) {
            value.forEach((element) => walk(element));

            return;
        }

        if (value === null || typeof value !== 'object') {
            return;
        }

        for (const child of Object.values(value)) {
            if (Array.isArray(child)) {
                child.sort((a, b) => Number(a?.id) - Number(b?.id));
            }

            walk(child);
        }
    };

    walk(records);

    return records;
}

/**
 * Cases typeorm answers differently for a reason outside the key
 * resolvers: a pick two relation hops deep without an include
 * (`realm.users.locale`) hydrates nothing in typeorm, for a column pick
 * (`realm.users.email`) as well.
 */
const TYPEORM_DIVERGENT = ['F11'];

/**
 * The key resolver parity cases executed by a real engine through
 * TypeORM and measured against `@rapiq/adapter-memory` over the same
 * rows: the same query must select, page and mount the same values.
 */
describe('key resolver parity (typeorm vs memory)', () => {
    let dataSource : DataSource;

    beforeAll(async () => {
        dataSource = createDataSource({
            ...createDataSourceOptions(),
            entities: [ParityRealm, ParityUser, ParityItem, ParityUserSetting, ParityUserAttribute],
        } as DataSourceOptions);
        await dataSource.initialize();
        await dataSource.synchronize();

        const data = keyResolverParityData;

        await dataSource.getRepository(ParityRealm).save(data.realms);
        await dataSource.getRepository(ParityUser).save(data.users);
        await dataSource.getRepository(ParityItem).save(data.items);
        await dataSource.getRepository(ParityUserSetting).save(data.user_settings);
        await dataSource.getRepository(ParityUserAttribute).save(data.user_attributes);
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    const runTypeorm = async (root: KeyResolverParityCase['root'], query: IQuery) => {
        const queryBuilder = root === 'users' ?
            dataSource.getRepository(ParityUser).createQueryBuilder('users') :
            dataSource.getRepository(ParityItem).createQueryBuilder('items');
        // one list for every root: a resolver serves the records of its
        // owner (the many-to-one relation joined on `user_id`) wherever a
        // query reaches them.
        const adapter = new TypeormAdapter({
            queryBuilder,
            keyResolvers: [
                keyTableResolver({
                    target: ParityUserSetting,
                    foreignKey: 'user_id',
                    keys: ['locale', 'theme'],
                    condition: keyResolverParitySettingsCondition,
                }),
                keyTableResolver({
                    target: ParityUserAttribute,
                    foreignKey: 'user_id',
                    prefix: 'attributes',
                }),
            ],
        });

        const { hydrate } = adapter.execute(query);
        const records = await queryBuilder.getMany() as ObjectLiteral[];

        await hydrate(records);

        return hasFieldConditions(query) ? applyFieldConditions(query.fields, records) : records;
    };

    const runMemory = (root: KeyResolverParityCase['root'], query: IQuery) => {
        const paths = keyResolverParityPaths[root];

        return applyQuery(query, buildKeyResolverParityRecords(root), {
            keyResolvers: [
                keyRowsResolver({
                    rows: keyResolverParityData.user_settings,
                    foreignKey: 'user_id',
                    keys: ['locale', 'theme'],
                    condition: keyResolverParitySettingsCondition,
                    paths: paths.settings,
                }),
                keyRowsResolver({
                    rows: keyResolverParityData.user_attributes,
                    foreignKey: 'user_id',
                    prefix: 'attributes',
                    paths: paths.attributes,
                }),
            ],
        }).data;
    };

    const run = async (parityCase: KeyResolverParityCase) => {
        const query = buildKeyResolverParityQuery(parityCase.input);
        const engine = dropRelationKeys(
            projectKeyResolverParityRecords(sortRelationElements(await runTypeorm(parityCase.root, query)), parityCase),
            parityCase,
        );
        const memory = projectKeyResolverParityRecords(runMemory(parityCase.root, query), parityCase);

        expect(engine).toEqual(memory);
        expect(engine).toEqual(parityCase.expected);
    };

    const cases = (divergent: boolean) => keyResolverParityCases
        .filter((item) => TYPEORM_DIVERGENT.includes(item.id) === divergent)
        .map((item) => [`${item.id} ${item.label}`, item] as const);

    it.each(cases(false))('%s', async (_name, parityCase) => run(parityCase));

    // fails until typeorm hydrates a pick two hops deep without an include.
    it.fails.each(cases(true))('%s (typeorm divergence)', async (_name, parityCase) => run(parityCase));
});
