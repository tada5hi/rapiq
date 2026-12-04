/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    SchemaRegistry,
    defineRelationsSchema,
    defineSchema,
    isBaseError,
} from '@rapiq/core';
import type { BaseError, IQuery } from '@rapiq/core';
import { SimpleParser, SimpleRelationsParser } from '../../../src';

type Hooks = {
    relations?: (name: string) => boolean,
    fields?: (names: string[]) => Record<string, boolean>,
    allowed?: string[],
};

function buildRegistry(hooks: Hooks = {}) : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        fields: {
            allowed: ['id', 'name'],
            ...(hooks.fields ? { validateMany: hooks.fields } : {}),
        },
        filters: { allowed: ['id', 'name', 'realm.name'] },
        relations: {
            ...(hooks.allowed ? { allowed: hooks.allowed } : {}),
            default: ['realm', 'attributes'],
            keyValue: ['attributes'],
            ...(hooks.relations ? { validate: hooks.relations } : {}),
        },
        groups: { allowed: ['name'] },
        aggregates: { functions: { count: {} } },
    }));
    registry.add(defineSchema({
        name: 'realm',
        fields: { default: ['id'], allowed: ['name'] },
        filters: { allowed: ['id', 'name'] },
        relations: { allowed: ['owner', 'items'], default: ['items'] },
    }));
    registry.add(defineSchema({
        name: 'owner',
        fields: { allowed: ['id'] },
    }));
    registry.add(defineSchema({
        name: 'items',
        fields: { allowed: ['id'] },
    }));

    return registry;
}

const names = (query: Pick<IQuery, 'relations'>) => query.relations.value.map((relation) => relation.name);

describe('relations.default', () => {
    it('applies the default when the client sends no include', () => {
        const parser = new SimpleParser(buildRegistry());

        for (const input of [{}, { relations: '' }, { relations: [] }, { relations: [''] }]) {
            expect(names(parser.parse(input, { schema: 'user' }))).toEqual(['realm', 'attributes']);
        }
    });

    it('applies the default on the async path too', async () => {
        const parser = new SimpleParser(buildRegistry());

        expect(names(await parser.parseAsync({}, { schema: 'user' }))).toEqual(['realm', 'attributes']);
    });

    it('is replaced by any explicit include, even of another relation', () => {
        const parser = new SimpleParser(buildRegistry({ allowed: ['items'] }));

        expect(names(parser.parse({ relations: ['items'] }, { schema: 'user' }))).toEqual(['items']);
        expect(names(parser.parse({ relations: ['realm'] }, { schema: 'user' }))).toEqual(['realm']);
    });

    it('counts as allowed, so the client may include a default explicitly', () => {
        const parser = new SimpleParser(buildRegistry({ allowed: ['items'] }));

        expect(names(parser.parse({ relations: ['attributes', 'unknown'] }, { schema: 'user' }))).toEqual(['attributes']);
    });

    it('never applies the default of a nested schema', () => {
        const parser = new SimpleParser(buildRegistry());

        expect(names(parser.parse({ relations: ['realm'] }, { schema: 'user' }))).toEqual(['realm']);
    });

    it('bypasses the relations hook, which still gates an explicit include', () => {
        const validate = vi.fn(() => false);
        const parser = new SimpleParser(buildRegistry({ relations: validate }));

        expect(names(parser.parse({}, { schema: 'user' }))).toEqual(['realm', 'attributes']);
        expect(validate).not.toHaveBeenCalled();

        expect(names(parser.parse({ relations: ['attributes'] }, { schema: 'user' }))).toEqual([]);
        expect(validate).toHaveBeenCalled();
    });

    it('projects the default fields of a default relation like of an explicit include', () => {
        const parser = new SimpleParser(buildRegistry());

        const fields = (input: Record<string, any>) => parser.parse(input, { schema: 'user' })
            .fields.value.map((field) => field.name);

        expect(fields({})).toEqual(fields({ relations: ['realm', 'attributes'] }));
        expect(fields({})).toContain('realm.id');
    });

    it('does not duplicate a default key-value relation a fieldset also implies', () => {
        const parser = new SimpleParser(buildRegistry({ fields: (keys) => Object.fromEntries(keys.map((key) => [key, true])) }));

        const query = parser.parse({ fields: { attributes: 'salary' } }, { schema: 'user' });

        expect(names(query)).toEqual(['realm', 'attributes']);
    });

    it('binds the key gate onto a default key-value relation', () => {
        const parser = new SimpleParser(buildRegistry({ fields: (keys) => Object.fromEntries(keys.map((key) => [key, key !== 'attributes.salary'])) }));

        const query = parser.parse({}, { schema: 'user' });
        const relation = query.relations.value.find((item) => item.name === 'attributes');

        expect(relation?.keyValueGate).toBeDefined();
        expect(relation!.keyValueGate!(['attributes.salary', 'attributes.department']))
            .toEqual(['attributes.department']);
    });

    it('drops the default includes of a grouped query silently, even under a throwing policy', () => {
        const parser = new SimpleParser(buildRegistry());

        const query = parser.parse(
            {
                groups: 'name',
                aggregates: 'count()',
                filters: { 'realm.name': 'x' },
            },
            {
                schema: 'user',
                throwOnFailure: true,
                groups: true,
                aggregates: true,
            },
        );

        expect(names(query)).toEqual(['realm']);
    });

    it('applies the default of a standalone relations parse', () => {
        const parser = new SimpleRelationsParser(new SchemaRegistry());
        const schema = defineRelationsSchema({ default: ['realm'] });

        expect(names({ relations: parser.parse(undefined, { schema }) })).toEqual(['realm']);
        expect(names({ relations: parser.parse('items', { schema }) })).toEqual([]);
    });
});

describe('relations without a default', () => {
    function buildPlainRegistry() : SchemaRegistry {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({ name: 'user', relations: { allowed: ['realm'] } }));
        registry.add(defineSchema({ name: 'realm' }));

        return registry;
    }

    it('yields no include for a blank input', () => {
        const parser = new SimpleParser(buildPlainRegistry());

        for (const input of [{}, { relations: '' }, { relations: [] }, { relations: [''] }]) {
            expect(names(parser.parse(input, { schema: 'user' }))).toEqual([]);
        }
    });

    it('still rejects a blank entry under a throwing policy', () => {
        const parser = new SimpleParser(buildPlainRegistry());

        for (const input of [{ relations: '' }, { relations: [''] }]) {
            let error: unknown;

            try {
                parser.parse(input, { schema: 'user', throwOnFailure: true });
            } catch (e) {
                error = e;
            }

            expect(isBaseError(error)).toBe(true);
            expect((error as BaseError).issues.map((issue) => issue.code))
                .toContain(ErrorCode.KEY_NOT_ALLOWED);
        }
    });
});
