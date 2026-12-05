/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { applyQuery, keyRowsResolver } from '../../../src';
import type { KeyResolverParityCase } from '../../data/key-resolver-parity';
import {
    buildKeyResolverParityQuery,
    buildKeyResolverParityRecords,
    keyResolverParityCases,
    keyResolverParityData,
    keyResolverParityPaths,
    keyResolverParitySettingsCondition,
    projectKeyResolverParityRecords,
} from '../../data/key-resolver-parity';

function run(parityCase: KeyResolverParityCase) {
    const paths = keyResolverParityPaths[parityCase.root];
    const { data } = applyQuery(
        buildKeyResolverParityQuery(parityCase.input),
        buildKeyResolverParityRecords(parityCase.root),
        {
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
        },
    );

    return projectKeyResolverParityRecords(data, parityCase);
}

describe('key resolver parity (memory)', () => {
    it.each(keyResolverParityCases.map((item) => [`${item.id} ${item.label}`, item] as const))('%s', (_name, parityCase) => {
        expect(run(parityCase)).toEqual(parityCase.expected);
    });
});

describe('projectKeyResolverParityRecords', () => {
    it('should keep a map the resolver mounted, and anything else as it is', () => {
        const parityCase : Pick<KeyResolverParityCase, 'root' | 'input'> = { root: 'users', input: { fields: ['id', 'attributes'] } };

        expect(projectKeyResolverParityRecords([{ id: 1, attributes: {} }], parityCase)).toEqual([{ id: 1, attributes: {} }]);

        // a backend mounting no map must fail the comparison.
        expect(projectKeyResolverParityRecords([{ id: 1, attributes: null }], parityCase)).toEqual([{ id: 1, attributes: null }]);
        expect(projectKeyResolverParityRecords([{ id: 1, attributes: null }], parityCase)).not.toEqual([{ id: 1, attributes: {} }]);
    });
});
