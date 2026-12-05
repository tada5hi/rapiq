/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, IQuery, ObjectLiteral } from '@rapiq/core';
import { eq, hasFieldConditions } from '@rapiq/core';
import { applyFieldConditions, applyQuery, keyRowsResolver } from '@rapiq/adapter-memory';
import { DrizzleAdapter, defineMetadata, keyRelationResolver } from '../../src';
import { createKeyValueEngine, keyValueDatamodel } from '../data/key-value';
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
 * The key resolver parity cases executed by a real drizzle engine
 * (in-memory sqlite) and measured against `@rapiq/adapter-memory` over
 * the same rows: the same query must select, page and mount the same
 * values.
 */
describe('engine: key resolver parity (drizzle vs memory)', () => {
    const engine = createKeyValueEngine(keyResolverParityData);

    const runDrizzle = async (root: KeyResolverParityCase['root'], query: IQuery) => {
        const adapter = new DrizzleAdapter({
            provider: 'sqlite',
            metadata: defineMetadata(keyValueDatamodel, root),
            // one list for every table: a resolver serves the records of
            // its table wherever a query reaches them.
            keyResolvers: [
                keyRelationResolver({
                    owner: 'users',
                    relation: 'settings',
                    keys: ['locale', 'theme'],
                    condition: keyResolverParitySettingsCondition,
                }),
                keyRelationResolver({
                    owner: 'users',
                    relation: 'attributeRows',
                    prefix: 'attributes',
                }),
            ],
        });

        const { config, hydrate } = adapter.execute(query);
        const records = await (engine.query[root].findMany as (input: unknown) => Promise<ObjectLiteral[]>)(config);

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

    it.each(keyResolverParityCases.map((item) => [`${item.id} ${item.label}`, item] as const))('%s', async (_name, parityCase) => {
        const query = buildKeyResolverParityQuery(parityCase.input);
        const drizzle = projectKeyResolverParityRecords(await runDrizzle(parityCase.root, query), parityCase);
        const memory = projectKeyResolverParityRecords(runMemory(parityCase.root, query), parityCase);

        expect(drizzle).toEqual(memory);
        expect(drizzle).toEqual(parityCase.expected);
    });

    it.each<[string, ICondition, number[]]>([
        ['a row the resolver condition excludes', eq('theme', 'light'), []],
        ['a root name', eq('locale', 'de'), [1]],
    ])('should select the users of %s as memory does', async (_name, filters, expected) => {
        const query = buildKeyResolverParityQuery({ fields: ['id'], filters });
        const ids = (records: ObjectLiteral[]) => records.map((record) => record.id);

        expect(ids(await runDrizzle('users', query))).toEqual(expected);
        expect(ids(runMemory('users', query))).toEqual(expected);
    });

    it('should compare case-sensitively on sqlite, the documented limitation', async () => {
        const query = buildKeyResolverParityQuery({ fields: ['id'], filters: eq('locale', 'DE') });

        expect(await runDrizzle('users', query)).toEqual([]);
    });
});
