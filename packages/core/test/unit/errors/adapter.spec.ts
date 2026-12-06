/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError, ErrorCode } from '../../../src';

describe('src/errors/adapter.ts', () => {
    describe('featureUnsupported', () => {
        it('carries the tag as a structured feature property (A6, plan 032)', () => {
            const error = AdapterError.featureUnsupported('filters:regex');

            expect(error.feature).toBe('filters:regex');
            expect(error.code).toBe(ErrorCode.FEATURE_UNSUPPORTED);
        });

        it('keeps the message text byte-identical', () => {
            const error = AdapterError.featureUnsupported('regexp');

            expect(error.message).toBe('The feature regexp is not supported by this adapter.');
        });
    });

    describe('keyResolverUnsupported', () => {
        it('refuses a filter on a claimed key with an issue trace at the key (a 400)', () => {
            const error = AdapterError.keyResolverUnsupported('filters', 'user.temperature');

            expect(error.feature).toBe('filters:key-resolver');
            expect(error.code).toBe(ErrorCode.FEATURE_UNSUPPORTED);
            expect(error.message).toBe('The key user.temperature is served by a key resolver, which the filters parameter cannot use.');
            expect(error.issues).toEqual([expect.objectContaining({
                code: ErrorCode.FEATURE_UNSUPPORTED,
                meta: { parameter: 'filters' },
                path: ['user', 'temperature'],
            })]);
        });
    });

    describe('keyResolverRelationSelected', () => {
        it('refuses a request selecting the relation of a key load, traced at the key it named', () => {
            const error = AdapterError.keyResolverRelationSelected('fields', 'settings.name');

            expect(error.feature).toBe('key-value:relation-selected');
            expect(error.issues).toEqual([expect.objectContaining({
                meta: { parameter: 'fields' },
                path: ['settings', 'name'],
            })]);
        });
    });

    describe('operatorUnsupported / conditionDetached', () => {
        it('leave feature undefined: the tag is featureUnsupported-specific', () => {
            expect(AdapterError.operatorUnsupported('mod').feature).toBeUndefined();
            expect(AdapterError.conditionDetached('mod').feature).toBeUndefined();
        });
    });
});
