/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Parameter,
    ResolutionScope,
    SchemaRegistry,
    defineFiltersSchema,
    defineSchema,
} from '../../../src';

type Owner = {
    id: number,
    name: string,
};

type Run = {
    agent: string,
    status: string,
    attempts: number,
    createdAt: Date,
    owner: Owner,
};

describe('src/schema/parameter/filters (strings)', () => {
    it('should expose and describe the declared string fields', () => {
        const schema = defineFiltersSchema({ allowed: ['agent'], strings: ['agent'] });

        expect(schema.strings).toEqual(['agent']);
        expect(schema.describe().strings).toEqual(['agent']);
        expect(defineFiltersSchema({}).describe().strings).toBeNull();
    });

    it('should not expose the strings list to description mutations', () => {
        const schema = defineFiltersSchema({ strings: ['agent'] });

        schema.describe().strings!.push('other');

        expect(schema.strings).toEqual(['agent']);
    });

    it('should tell string fields through the schema owning a canonical key', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema<Run>({
            name: 'run',
            filters: { strings: ['agent'] },
            schemaMapping: { owner: 'owner' },
        }));
        registry.add(defineSchema<Owner>({
            name: 'owner',
            filters: { strings: ['name'] },
        }));

        const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'run');

        expect(scope.isStringField('agent')).toBe(true);
        expect(scope.isStringField('attempts')).toBe(false);
        expect(scope.isStringField('owner.name')).toBe(true);
        expect(scope.isStringField('owner.id')).toBe(false);
        expect(scope.isStringField('name')).toBe(false);

        const unbound = ResolutionScope.for(registry, Parameter.FILTERS);

        expect(unbound.isStringField('agent')).toBe(false);
    });
});
