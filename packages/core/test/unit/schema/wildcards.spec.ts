/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    Field,
    FieldOperator,
    Fields,
    KeyResolutionErrorCode,
    Parameter,
    ResolutionScope,
    SchemaRegistry,
    bindKeyGate,
    composeKeyGates,
    defineQuery,
    defineSchema,
} from '../../../src';
import type { KeyGate, MapKeys, WildcardKeys } from '../../../src';
import { isFreeFormKeyValid, matchWildcard } from '../../../src/utils';

function buildRegistry() : SchemaRegistry {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({
        name: 'user',
        fields: { allowed: ['id', 'attributes.*'] },
        filters: { allowed: ['id', 'attributes.*'] },
        sorts: { allowed: ['id'] },
    }));
    registry.add(defineSchema<Record<string, any>>({
        name: 'user_role',
        filters: { allowed: ['id'] },
        relations: { allowed: ['user'] },
        schemaMapping: { user: 'user' },
    }));

    return registry;
}

describe('wildcard allow-list entries', () => {
    describe('utils', () => {
        it('matches a wildcard entry, everything after the prefix being one key', () => {
            expect(matchWildcard(['id', 'attributes.*'], 'attributes.app.theme')).toEqual({ prefix: 'attributes', key: 'app.theme' });
            expect(matchWildcard(['id', 'attributes.*'], 'attributes')).toBeUndefined();
            expect(matchWildcard(['id', 'attributes.*'], 'attributes.')).toEqual({ prefix: 'attributes', key: '' });
            expect(matchWildcard(['id', 'attributes.*'], 'attributesx.a')).toBeUndefined();
        });

        it('checks the free-form key grammar', () => {
            for (const key of ['department', 'app.theme', 'app-theme', 'oidc:sub', '2fa', 'tags.0']) {
                expect(isFreeFormKeyValid(key)).toBe(true);
            }

            for (const key of ['', '-x', 'x-', 'a..b', 'a.', '.a', 'a\\.b', 'a b', '__proto__', 'app.constructor']) {
                expect(isFreeFormKeyValid(key)).toBe(false);
            }
        });
    });

    describe('schema', () => {
        it('refuses a malformed wildcard entry in any allow-list', () => {
            const entries = ['*', '.*', 'attributes.**', 'attributes.*.x', 'a.b.*', '__proto__.*'];

            for (const parameter of ['fields', 'filters', 'sorts']) {
                for (const entry of entries) {
                    expect(() => defineSchema({ name: 'x', [parameter]: { allowed: ['id', entry] } }))
                        .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));
                }
            }
        });

        it('refuses a wildcard in a default', () => {
            expect(() => defineSchema({ name: 'x', fields: { default: ['a.*'] } as any }))
                .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));
            expect(() => defineSchema({ name: 'x', sorts: { allowed: ['id'], default: { 'attributes.*': 'ASC' } } as any }))
                .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));
            expect(() => defineSchema({ name: 'x', sorts: { default: { '*': 'ASC' } } as any }))
                .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));
        });

        it('refuses a malformed wildcard or a wildcard default set after construction', () => {
            const schema = defineSchema({
                name: 'x',
                fields: { allowed: ['id', 'attributes.*'] },
                filters: { allowed: ['id', 'attributes.*'] },
            });

            expect(() => schema.fields.setDefault(['attributes.*'] as any))
                .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));
            expect(() => schema.fields.setAllowed(['a.**'] as any))
                .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));
            expect(() => schema.filters.setAllowed(['a.b.*'] as any))
                .toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));

            // a refused list is never assigned
            expect(schema.fields.default).toEqual([]);
            expect(schema.fields.allowed).toEqual(['id', 'attributes.*']);
            expect(schema.filters.allowed).toEqual(['id', 'attributes.*']);
        });

        it('refuses a wildcard prefix the schema also declares a relation', () => {
            expect(() => defineSchema({
                name: 'x',
                fields: { allowed: ['id', 'attributes.*'] },
                relations: { keyValue: ['attributes'] } as any,
            })).toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));
            expect(() => defineSchema({
                name: 'x',
                filters: { allowed: ['id', 'realm.*'] },
                relations: { allowed: ['realm'] },
            })).toThrow(expect.objectContaining({ code: ErrorCode.SCHEMA_WILDCARD_INVALID }));
        });

        it('types wildcard entries for string-indexed map properties', () => {
            type Profile = {
                id: string, 
                name: string, 
                attributes?: Record<string, unknown> | null 
            };

            const schema = defineSchema<Profile>({
                name: 'profile',
                fields: { allowed: ['id', 'attributes.*'] },
                filters: { allowed: ['id', 'attributes.*'] },
                sorts: { allowed: ['attributes.*'] },
            });

            // @ts-expect-error a scalar column takes no wildcard
            const scalar : WildcardKeys<Profile> = 'name.*';

            const query = defineQuery<Profile>({ fields: ['id', 'attributes.department', '-attributes.app.theme'] });

            expectTypeOf<MapKeys<Profile>>().toEqualTypeOf<'attributes'>();
            expect(query.fields.value.map((field) => field.name)).toEqual(['id', 'attributes.department', 'attributes.app.theme']);
            expect(schema.fields.allowed).toEqual(['id', 'attributes.*']);
            expect(scalar).toBeDefined();
        });
    });

    describe('resolver', () => {
        it('resolves a key below a wildcard as one name of the scope', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

            expect(scope.resolveKey('attributes.app.theme')).toMatchObject({
                success: true,
                name: 'attributes.app.theme',
                path: [],
            });
        });

        it('refuses an invalid or reserved key, a bare prefix and an array operator target', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user');

            expect(scope.resolveKey('attributes.-x')).toMatchObject({ success: false, code: KeyResolutionErrorCode.KEY_INVALID });
            expect(scope.resolveKey('attributes.a.__proto__')).toMatchObject({ success: false, code: KeyResolutionErrorCode.KEY_INVALID });
            expect(scope.resolveKey('attributes')).toMatchObject({ success: false, code: KeyResolutionErrorCode.KEY_NOT_PERMITTED });
            expect(scope.resolveKey('attributes.tags', 'attributes.tags', { relationTarget: true }))
                .toMatchObject({ success: false, code: KeyResolutionErrorCode.KEY_NOT_PERMITTED });
        });

        it('admits the bare prefix as a whole-prefix read of fields only', () => {
            const registry = buildRegistry();
            const fields = ResolutionScope.for(registry, Parameter.FIELDS, 'user');

            expect(fields.resolveKey('attributes')).toMatchObject({ success: true, name: 'attributes' });
            expect(fields.isWildcardPrefix('attributes')).toBe(true);
            expect(fields.isWildcardPrefix('id')).toBe(false);
        });

        it('refuses a key below a prefix the parameter declares no wildcard for', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.SORTS, 'user');

            expect(scope.resolveKey('attributes.x').success).toBe(false);
        });

        it('applies below a relation, recording only the relation traversed', () => {
            const sink : { path: string }[] = [];
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user_role', { obligationSink: sink as any });

            expect(scope.resolveKey('user.attributes.department')).toMatchObject({
                success: true,
                name: 'attributes.department',
                path: ['user'],
            });
            expect(sink.map((entry) => entry.path)).toEqual(['user']);
        });

        it('records no relation obligation for a whole-prefix read named like a registered schema', () => {
            const registry = buildRegistry();

            registry.add(defineSchema({ name: 'attributes', fields: { allowed: ['id'] } }));

            const root : { path: string }[] = [];
            const nested : { path: string }[] = [];

            expect(ResolutionScope.for(registry, Parameter.FIELDS, 'user', { obligationSink: root as any })
                .resolveKey('attributes')).toMatchObject({ success: true, name: 'attributes' });
            expect(ResolutionScope.for(registry, Parameter.FIELDS, 'user_role', { obligationSink: nested as any })
                .resolveKey('user.attributes')).toMatchObject({ success: true, name: 'attributes', path: ['user'] });

            expect(root).toEqual([]);
            expect(nested.map((entry) => entry.path)).toEqual(['user']);
        });

        it('owns the full name for the filters hook and never descends into the prefix', () => {
            const scope = ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user_role');

            expect(scope.lookupOwner('user.attributes.app.theme')).toMatchObject({
                name: 'attributes.app.theme',
                path: ['user'],
            });
            expect(ResolutionScope.for(buildRegistry(), Parameter.FILTERS, 'user', { throwOnFailure: true })
                .descend('attributes') instanceof ResolutionScope).toBe(false);
        });
    });

    describe('fields execute', () => {
        const options = { default: [], allowed: ['id', 'name', 'attributes.*'] };

        it('never expands a wildcard entry into the projection', () => {
            expect(new Fields().execute(options).value.map((field) => field.name)).toEqual(['id', 'name']);
        });

        it('admits names below a wildcard and the prefix itself', () => {
            const output = new Fields([new Field('attributes.app.theme'), new Field('attributes'), new Field('other')]).execute(options);

            expect(output.value.map((field) => field.name)).toEqual(['attributes.app.theme', 'attributes']);
        });

        it('keeps an exclusion below a whole-prefix read only', () => {
            const read = new Fields([new Field('attributes'), new Field('attributes.salary', FieldOperator.EXCLUDE)]).execute(options);
            const none = new Fields([new Field('id'), new Field('attributes.salary', FieldOperator.EXCLUDE)]).execute(options);

            expect(read.value.map((field) => [field.name, field.operator])).toEqual([
                ['attributes', undefined],
                ['attributes.salary', FieldOperator.EXCLUDE],
            ]);
            expect(none.value.map((field) => field.name)).toEqual(['id']);
        });

        it('keeps the deferred gate of a field', () => {
            const gate : KeyGate = (names) => names;
            const output = new Fields([new Field('attributes', undefined, undefined, gate)]).execute(options);

            expect(output.value[0]!.keyGate).toBe(gate);
        });
    });

    describe('deferred gate', () => {
        it('composes on merge: a name survives only if both sides keep it', async () => {
            const left = new Fields([new Field('attributes', undefined, undefined, (names) => names.filter((name) => name !== 'a'))]);
            const right = new Fields([new Field('attributes', undefined, undefined, async (names) => names.filter((name) => name !== 'b'))]);
            const only = new Fields([new Field('attributes')]);

            const merged = left.merge(right).value[0]!;

            await expect(merged.keyGate!(['a', 'b', 'c'])).resolves.toEqual(['c']);
            expect(only.merge(left).value[0]!.keyGate!(['a', 'c'])).toEqual(['c']);
            expect(composeKeyGates(undefined, undefined)).toBeUndefined();
        });

        it('binds a fields hook over the full names and answers with the keys below the prefix', () => {
            const seen : [string, unknown][] = [];
            const schema = defineSchema({
                name: 'user',
                fields: {
                    allowed: ['attributes.*'],
                    validate: (name: string, _context: unknown, path: unknown) => {
                        seen.push([name, (path as { path?: string }).path]);

                        return name !== 'attributes.salary';
                    },
                },
            });

            const gate = bindKeyGate(schema.fields, undefined, { prefix: 'attributes', path: 'user' })!;

            expect(gate(['department', 'salary', 'department'])).toEqual(['department']);
            expect(seen).toEqual([['attributes.department', 'user'], ['attributes.salary', 'user']]);
            expect(bindKeyGate(defineSchema({ name: 'x' }).fields, undefined, { prefix: 'attributes' })).toBeUndefined();
        });
    });
});
