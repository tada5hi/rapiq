/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    KeyResolutionErrorCode,
    Parameter,
    ResolutionScope,
    SchemaRegistry,
} from '../../../src';
import { isRelationNameValid } from '../../../src/utils/property-name';

/**
 * An empty path segment (`.a`, `a..b`) names no relation. A scope without
 * an allow-list accepts every other relation name, so it must refuse this
 * one itself.
 */
describe('src/schema/resolver (empty segments)', () => {
    const registry = new SchemaRegistry();

    it.each([
        Parameter.FIELDS,
        Parameter.FILTERS,
        Parameter.SORTS,
        Parameter.RELATIONS,
    ])('should refuse an empty segment in an unbound %s scope', (parameter) => {
        const scope = ResolutionScope.for(registry, parameter);

        expect(scope.descend('')).toMatchObject({
            success: false,
            code: KeyResolutionErrorCode.KEY_INVALID,
        });
        expect(scope.resolveKey('realm..name').success).toBeFalsy();
        expect(scope.resolveKey('realm.name').success).toBeTruthy();
    });

    it('should refuse a relation path with an empty segment', () => {
        expect(isRelationNameValid('realm.owner')).toBeTruthy();
        expect(isRelationNameValid('realm..owner')).toBeFalsy();
        expect(isRelationNameValid('realm.')).toBeFalsy();
    });
});
