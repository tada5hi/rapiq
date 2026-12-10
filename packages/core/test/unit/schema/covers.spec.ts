/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { defineSchema } from '../../../src';

type Run = {
    id: string,
    attributes: Record<string, any>,
    other: Record<string, any>,
};

describe('src/schema (covers)', () => {
    const schema = defineSchema<Run>({
        fields: { allowed: ['id', 'attributes.*'] },
        filters: { allowed: ['id', 'attributes.*'] },
    });

    for (const parameter of ['fields', 'filters'] as const) {
        it(`should answer what the ${parameter} parser accepts`, () => {
            const sub = schema[parameter];

            expect(sub.covers('id')).toBe(true);
            expect(sub.covers('attributes.team')).toBe(true);
            expect(sub.covers('attributes.a.b')).toBe(true);
            expect(sub.covers('attributes.__proto__')).toBe(false);
            expect(sub.covers('attributes.')).toBe(false);
            expect(sub.covers('attributes.*')).toBe(false);
            expect(sub.covers('other.x')).toBe(false);
            expect(sub.covers('name')).toBe(false);
        });
    }

    it('should leave isValid unchanged for keys below a wildcard', () => {
        expect(schema.fields.isValid('attributes.team')).toBe(false);
        expect(schema.fields.isValid('id')).toBe(true);
    });

    it('should accept any valid name without an allow-list, unless strict', () => {
        expect(defineSchema<Run>({}).filters.covers('id')).toBe(true);
        expect(defineSchema<Run>({}).fields.covers('id')).toBe(true);
        expect(defineSchema<Run>({ strict: true }).filters.covers('id')).toBe(false);
        expect(defineSchema<Run>({ strict: true }).fields.covers('id')).toBe(false);
        expect(defineSchema<Run>({ fields: { strict: true } }).fields.covers('id')).toBe(false);
    });

    it('should refuse a reserved key segment without an allow-list', () => {
        for (const parameter of ['fields', 'filters'] as const) {
            const sub = defineSchema<Run>({})[parameter];

            for (const key of ['__proto__', 'constructor', 'prototype', 'id.__proto__', 'attributes.constructor']) {
                expect(sub.covers(key)).toBe(false);
            }
        }
    });

    it('should answer for canonical keys, not aliases', () => {
        const aliased = defineSchema<Run>({ filters: { allowed: ['id'], mapping: { key: 'id' } } });

        expect(aliased.filters.covers('id')).toBe(true);
        expect(aliased.filters.covers('key')).toBe(false);
    });
});
