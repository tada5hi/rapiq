/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { SchemaError, defineSchema } from '@rapiq/core';
import type { Datamodel } from '../../../src';
import { assertSchemaMatchesTable } from '../../../src';

const datamodel : Datamodel = {
    samples: {
        columns: {
            id: { dataType: 'number', primary: true },
            name: { dataType: 'string' },
            active: 'boolean',
            created_at: { dataType: 'date' },
            payload: { dataType: 'json' },
            big: { dataType: 'bigint' },
            blob: { dataType: 'buffer' },
            tags: { dataType: 'array' },
            point: { dataType: 'custom' },
            note: { nullable: true },
        },
    },
};

describe('src/schema/assert.ts (types)', () => {
    it('should refuse a declared type contradicting the column', () => {
        const schema = defineSchema({
            name: 'sample',
            types: { name: 'integer' },
        });

        expect(() => assertSchemaMatchesTable(schema, datamodel, 'samples'))
            .toThrow(SchemaError);
        expect(() => assertSchemaMatchesTable(schema, datamodel, 'samples'))
            .toThrow('The type declared for name is invalid: integer does not narrow the column type string.');
    });

    it('should refuse a declared type contradicting a shorthand column', () => {
        const schema = defineSchema({
            name: 'sample',
            types: { active: 'string' },
        });

        expect(() => assertSchemaMatchesTable(schema, datamodel, 'samples'))
            .toThrow(SchemaError);
    });

    it('should accept a declared type matching or narrowing the column', () => {
        const schema = defineSchema({
            name: 'sample',
            types: {
                id: 'integer',
                name: 'uuid',
                active: 'boolean',
                created_at: 'date',
                payload: 'json',
            },
        });

        expect(() => assertSchemaMatchesTable(schema, datamodel, 'samples')).not.toThrow();
    });

    it('should accept any declaration on a column without a checked data type', () => {
        const schema = defineSchema({
            name: 'sample',
            types: {
                big: 'string',
                blob: 'string',
                tags: 'json',
                point: 'number',
                note: 'date',
            },
        });

        expect(() => assertSchemaMatchesTable(schema, datamodel, 'samples')).not.toThrow();
    });
});
