/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Condition } from '@rapiq/core';
import {
    ErrorCode,
    FilterCompoundOperator,
    Filters,
    Query,
    eq,
    exists,
    gt,
    inArray,
    lte,
    ne,
    nin,
    not,
} from '@rapiq/core';
import type { Datamodel, DatamodelField } from '../../src';
import { PrismaAdapter, defineMetadata } from '../../src';

const field = (
    name: string,
    type: string,
    extra: Partial<DatamodelField> = {},
) : DatamodelField => ({
    name,
    kind: 'scalar',
    isList: false,
    isRequired: false,
    type,
    ...extra,
});

/**
 * `plain` is postgres' `json` (`@db.Json`), `binary` the default
 * `jsonb`, `document` a required one.
 */
const datamodel : Datamodel = {
    models: [{
        name: 'Document',
        fields: [
            field('id', 'Int', { isId: true, isRequired: true }),
            field('plain', 'Json', { nativeType: ['Json', []] }),
            field('binary', 'Json'),
            field('document', 'Json', { isRequired: true }),
        ],
    }],
};

function build(condition: Condition, provider: 'postgresql' | 'mysql' = 'postgresql') {
    const adapter = new PrismaAdapter({ provider, metadata: defineMetadata(datamodel, 'Document') });
    const { args } = adapter.execute(new Query({ filters: new Filters(FilterCompoundOperator.AND, [condition]) }));

    return args.where;
}

describe('src/adapter/where.ts (json fields)', () => {
    // postgres has no ordering operator for `json`: prisma would answer
    // the filter with P2039 (42883), a server error.
    it('should refuse ordering a json field before the query runs', () => {
        for (const condition of [gt('plain', 5), lte('plain', 5)]) {
            expect(() => build(condition)).toThrowError(expect.objectContaining({
                code: ErrorCode.FEATURE_UNSUPPORTED,
                feature: 'filters:comparison',
                issues: [expect.objectContaining({ path: ['plain'] })],
            }));
        }
    });

    it('should leave ordering a native json field to mysql, whose JSON orders', () => {
        expect(build(gt('plain', 5), 'mysql')).toEqual({ plain: { gt: 5 } });
        expect(build(lte('plain', 5), 'mysql')).toEqual({ plain: { lte: 5 } });
    });

    // prisma's Json filter has no `in` and reads a database null only
    // as `Prisma.DbNull` on every provider (mysql's generated client
    // included).
    it('should render membership and refuse a null test on mysql alike', () => {
        expect(build(inArray('binary', ['hello', 7]), 'mysql')).toEqual({ OR: [{ binary: { equals: 'hello' } }, { binary: { equals: 7 } }] });
        expect(() => build(eq('binary', null), 'mysql'))
            .toThrowError(expect.objectContaining({ feature: 'filters:comparison' }));
    });

    it('should leave equality on a json field and ordering on a jsonb field to prisma', () => {
        expect(build(eq('plain', 'hello'))).toEqual({ plain: { equals: 'hello' } });
        expect(build(gt('binary', 5))).toEqual({ binary: { gt: 5 } });
    });

    it('should render membership as one equals per member', () => {
        expect(build(inArray('binary', ['hello', 7]))).toEqual({ OR: [{ binary: { equals: 'hello' } }, { binary: { equals: 7 } }] });
        expect(build(nin('document', ['hello', 7]))).toEqual({ AND: [{ document: { not: 'hello' } }, { document: { not: 7 } }] });
        expect(build(not(inArray('document', ['hello'])))).toEqual({ AND: [{ document: { not: 'hello' } }] });
    });

    it('should drop the dead null member of a required json field', () => {
        expect(build(inArray('document', ['hello', null]))).toEqual({ OR: [{ document: { equals: 'hello' } }] });
        expect(build(ne('document', 'hello'))).toEqual({ document: { not: 'hello' } });
    });

    it('should refuse a test for a database null on a nullable json field', () => {
        const refused = expect.objectContaining({
            code: ErrorCode.FEATURE_UNSUPPORTED,
            feature: 'filters:comparison',
            issues: [expect.objectContaining({ path: ['binary'] })],
        });

        for (const condition of [
            eq('binary', null),
            ne('binary', null),
            exists('binary', true),
            exists('binary', false),
            inArray('binary', ['hello', null]),
            nin('binary', ['hello', null]),
            // the null-inclusive complement needs a null arm
            ne('binary', 'hello'),
            nin('binary', ['hello']),
        ]) {
            expect(() => build(condition)).toThrowError(refused);
        }
    });
});
