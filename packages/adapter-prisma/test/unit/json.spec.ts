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
    gt,
    lte,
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
 * `jsonb`.
 */
const datamodel : Datamodel = {
    models: [{
        name: 'Document',
        fields: [
            field('id', 'Int', { isId: true, isRequired: true }),
            field('plain', 'Json', { nativeType: ['Json', []] }),
            field('binary', 'Json'),
        ],
    }],
};

function build(condition: Condition) {
    const adapter = new PrismaAdapter({ provider: 'postgresql', metadata: defineMetadata(datamodel, 'Document') });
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

    it('should leave equality on a json field and ordering on a jsonb field to prisma', () => {
        expect(build(eq('plain', 'hello'))).toEqual({ plain: { equals: 'hello' } });
        expect(build(gt('binary', 5))).toEqual({ binary: { gt: 5 } });
    });
});
