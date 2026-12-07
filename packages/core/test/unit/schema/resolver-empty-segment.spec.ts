/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    KeyResolutionErrorCode,
    Parameter,
    ResolutionScope,
    SchemaRegistry,
    defineSchema,
} from '../../../src';
import { isRelationNameValid } from '../../../src/utils/property-name';

/**
 * A relation segment no allow-list governs must still be a relation
 * name: an empty (`.a`, `a..b`) or malformed (`re alm`) segment names no
 * relation, and a backend would join one that does not exist.
 */
describe('src/schema/resolver (malformed segments)', () => {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({ name: 'user' }));

    it.each([
        Parameter.FIELDS,
        Parameter.FILTERS,
        Parameter.SORTS,
        Parameter.RELATIONS,
    ])('should refuse a malformed segment of a %s key', (parameter) => {
        for (const scope of [
            ResolutionScope.for(registry, parameter),
            ResolutionScope.for(registry, parameter, 'user'),
        ]) {
            for (const segment of ['', ' ', 're alm']) {
                expect(scope.descend(segment)).toMatchObject({
                    success: false,
                    code: KeyResolutionErrorCode.KEY_INVALID,
                });
            }

            expect(scope.resolveKey('realm..name').success).toBeFalsy();
        }

        // a well-formed segment still descends where no schema gates it.
        expect(ResolutionScope.for(registry, parameter).resolveKey('realm-1.name').success).toBeTruthy();
    });

    it('should judge a hop a relation list governs by that list alone', () => {
        const local = new SchemaRegistry();

        local.add(defineSchema<{ 're alm': { name: string } }>({
            name: 'user',
            relations: { allowed: ['re alm'] },
        }));
        local.add(defineSchema({ name: 're alm' }));

        for (const parameter of [Parameter.FIELDS, Parameter.FILTERS, Parameter.SORTS]) {
            const scope = ResolutionScope.for(local, parameter, 'user');

            expect(scope.descend('re alm')).toBeInstanceOf(ResolutionScope);
            // the list refuses it, or no schema answers to it.
            expect(scope.descend('')).toMatchObject({ success: false });
            expect(scope.resolveKey('realm..name').success).toBeFalsy();
        }
    });

    it('should judge like its scope and record nothing when silent', () => {
        const strict = ResolutionScope.for(registry, Parameter.FIELDS, 'user', {
            throwOnFailure: true,
            strict: true,
        });

        // the strict verdict carries over, the throw does not.
        expect(() => strict.resolveKey('realm.name')).toThrow();
        expect(strict.silent().resolveKey('realm.name')).toMatchObject({ success: false });

        const loose = ResolutionScope.for(registry, Parameter.FIELDS);

        expect(loose.silent().resolveKey('realm-1.name').success).toBeTruthy();
        expect(loose.silent().resolveKey('realm..name').success).toBeFalsy();
    });

    it('should report an empty segment at its position with the raw key', () => {
        const scope = ResolutionScope.for(registry, Parameter.FIELDS, undefined, { throwOnFailure: true });

        expect(() => scope.resolveKey('realm..name')).toThrow(expect.objectContaining({
            code: ErrorCode.KEY_INVALID,
            issues: [expect.objectContaining({
                path: ['realm'],
                meta: expect.objectContaining({ key: 'realm..name' }),
            })],
        }));
    });

    it('should refuse a relation path with an empty segment', () => {
        expect(isRelationNameValid('realm.owner')).toBeTruthy();
        expect(isRelationNameValid('realm..owner')).toBeFalsy();
    });
});
