/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AggregatesSchema,
    FieldsSchema,
    FiltersSchema,
    GroupsSchema,
    KeyResolutionErrorCode,
    PaginationSchema,
    RelationsSchema,
    SortsSchema,
} from '../../../src';

const LAX = { strict: false };
const STRICT = { strict: true };

/**
 * Each sub-schema judges a local (alias-resolved) name of its own
 * parameter: `undefined` permits it, a code refuses it.
 */
describe('src/schema/parameter/*/schema.ts (checkName)', () => {
    describe('FieldsSchema', () => {
        it('should judge a declared allow-list or default', () => {
            const schema = new FieldsSchema({ allowed: ['id'], default: ['name'] });

            expect(schema.checkName('id', LAX)).toBeUndefined();
            expect(schema.checkName('name', LAX)).toBeUndefined();
            expect(schema.checkName('email', LAX)).toEqual(KeyResolutionErrorCode.KEY_NOT_PERMITTED);
        });

        it('should judge an undeclared allow-list by strictness and name grammar', () => {
            const schema = new FieldsSchema();

            expect(schema.checkName('id', LAX)).toBeUndefined();
            expect(schema.checkName('1id', LAX)).toEqual(KeyResolutionErrorCode.KEY_INVALID);
            expect(schema.checkName('id', STRICT)).toEqual(KeyResolutionErrorCode.KEY_NOT_PERMITTED);
        });
    });

    describe('FiltersSchema', () => {
        it('should judge a declared allow-list', () => {
            const schema = new FiltersSchema({ allowed: ['id'] });

            expect(schema.checkName('id', STRICT)).toBeUndefined();
            expect(schema.checkName('name', LAX)).toEqual(KeyResolutionErrorCode.KEY_NOT_PERMITTED);
        });

        it('should judge an undeclared allow-list by strictness and name grammar', () => {
            const schema = new FiltersSchema();

            expect(schema.checkName('id', LAX)).toBeUndefined();
            expect(schema.checkName('1id', LAX)).toEqual(KeyResolutionErrorCode.KEY_INVALID);
            expect(schema.checkName('id', STRICT)).toEqual(KeyResolutionErrorCode.KEY_NOT_PERMITTED);
        });
    });

    describe('SortsSchema', () => {
        it('should judge an allow-list derived from the default', () => {
            const schema = new SortsSchema({ default: { id: 'DESC' } });

            expect(schema.checkName('id', STRICT)).toBeUndefined();
            expect(schema.checkName('name', LAX)).toEqual(KeyResolutionErrorCode.KEY_NOT_PERMITTED);
        });

        it('should judge an undeclared allow-list by strictness and name grammar', () => {
            const schema = new SortsSchema();

            expect(schema.checkName('id', LAX)).toBeUndefined();
            expect(schema.checkName('1id', LAX)).toEqual(KeyResolutionErrorCode.KEY_INVALID);
            expect(schema.checkName('id', STRICT)).toEqual(KeyResolutionErrorCode.KEY_NOT_PERMITTED);
        });
    });

    describe('RelationsSchema', () => {
        it('should judge a declared allow-list or default', () => {
            const schema = new RelationsSchema({ allowed: ['realm.owner'], default: ['items'] });

            expect(schema.checkName('realm.owner', STRICT)).toBeUndefined();
            expect(schema.checkName('items', STRICT)).toBeUndefined();
            expect(schema.checkName('realm', LAX)).toEqual(KeyResolutionErrorCode.KEY_NOT_PERMITTED);
        });

        it('should judge an undeclared allow-list by strictness and relation grammar', () => {
            const schema = new RelationsSchema();

            expect(schema.checkName('user-roles', LAX)).toBeUndefined();
            expect(schema.checkName('realm!', LAX)).toEqual(KeyResolutionErrorCode.KEY_INVALID);
            expect(schema.checkName('realm', STRICT)).toEqual(KeyResolutionErrorCode.KEY_NOT_PERMITTED);
        });
    });

    describe('GroupsSchema / AggregatesSchema', () => {
        it('should refuse every name: terms resolve through resolveCallTerm', () => {
            expect(new GroupsSchema().checkName()).toEqual(KeyResolutionErrorCode.KEY_NOT_PERMITTED);
            expect(new AggregatesSchema().checkName()).toEqual(KeyResolutionErrorCode.KEY_NOT_PERMITTED);
        });
    });

    describe('PaginationSchema', () => {
        it('should have no verdict', () => {
            expect(new PaginationSchema({}).checkName('limit', STRICT)).toBeUndefined();
        });
    });
});
