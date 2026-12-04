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

/**
 * A reserved name (`__proto__`, `constructor`, `prototype`) is never a key:
 * not as a leaf, not as a relation segment, and not even on a schema that
 * declares no allow-list, where every other identifier is accepted.
 */
describe('src/schema/resolver (reserved names)', () => {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({ name: 'user', relations: { allowed: ['realm'] } }));
    registry.add(defineSchema({ name: 'realm' }));

    const PARAMETERS = [
        Parameter.FIELDS,
        Parameter.FILTERS,
        Parameter.SORTS,
        Parameter.RELATIONS,
    ] as const;

    const KEYS : [string, string][] = [
        ['__proto__', '__proto__'],
        ['constructor', 'constructor'],
        ['prototype', 'prototype'],
        ['realm.constructor', 'constructor'],
        ['constructor.id', 'constructor'],
        ['realm.__proto__.id', '__proto__'],
    ];

    for (const parameter of PARAMETERS) {
        it.each(KEYS)(`should refuse %s as a ${parameter} key`, (key, segment) => {
            const scope = ResolutionScope.for(registry, parameter, 'user');

            expect(scope.resolveKey(key)).toMatchObject({
                success: false,
                code: KeyResolutionErrorCode.KEY_INVALID,
                segment,
            });
        });

        it(`should still resolve an ordinary ${parameter} key of an open schema`, () => {
            const scope = ResolutionScope.for(registry, parameter, 'user');

            expect(scope.resolveKey('realm').success).toBeTruthy();
        });
    }

    it.each([Parameter.FIELDS, Parameter.FILTERS])('should refuse a group-prefixed reserved segment in an unbound %s scope', (parameter) => {
        const scope = ResolutionScope.for(registry, parameter);

        expect(scope.resolveKey('0:__proto__.a')).toMatchObject({
            success: false,
            code: KeyResolutionErrorCode.KEY_INVALID,
        });
        expect(scope.resolveKey('constructor')).toMatchObject({
            success: false,
            code: KeyResolutionErrorCode.KEY_INVALID,
        });
    });

    describe('behind a mapping alias', () => {
        const aliased = new SchemaRegistry();

        aliased.add(defineSchema({
            name: 'user',
            relations: { allowed: ['realm'] },
            fields: { mapping: { constructor: 'name', prototype: 'realm' } },
            filters: { mapping: { constructor: 'name', prototype: 'realm' } },
            sorts: { mapping: { constructor: 'name', prototype: 'realm' } },
        }));
        aliased.add(defineSchema({ name: 'realm' }));

        const ALIASED = [Parameter.FIELDS, Parameter.FILTERS, Parameter.SORTS] as const;

        for (const parameter of ALIASED) {
            it.each([
                ['constructor', 'constructor'],
                ['prototype.id', 'prototype'],
            ])(`should drop the aliased %s ${parameter} key`, (key, segment) => {
                const scope = ResolutionScope.for(aliased, parameter, 'user');

                expect(scope.resolveKey(key)).toMatchObject({
                    success: false,
                    code: KeyResolutionErrorCode.KEY_INVALID,
                    segment,
                });
            });

            it.each(['constructor', 'prototype.id'])(`should throw for the aliased %s ${parameter} key under throwOnFailure`, (key) => {
                const scope = ResolutionScope.for(aliased, parameter, 'user', { throwOnFailure: true });

                expect(() => scope.resolveKey(key)).toThrowError(expect.objectContaining({ code: ErrorCode.KEY_INVALID }));
            });
        }

        it('should refuse an aliased reserved relation segment on descend', () => {
            const scope = ResolutionScope.for(aliased, Parameter.FILTERS, 'user');

            expect(scope.descend('prototype')).toMatchObject({
                success: false,
                code: KeyResolutionErrorCode.KEY_INVALID,
            });
        });

        it('should still resolve the alias target itself', () => {
            const scope = ResolutionScope.for(aliased, Parameter.FILTERS, 'user');

            expect(scope.resolveKey('name').success).toBeTruthy();
            expect(scope.resolveKey('realm.id').success).toBeTruthy();
        });
    });

    it('should refuse a reserved relation segment on descend', () => {
        const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');

        expect(scope.descend('constructor')).toMatchObject({
            success: false,
            code: KeyResolutionErrorCode.KEY_INVALID,
            segment: 'constructor',
        });
    });
});
