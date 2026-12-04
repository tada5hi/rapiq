/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { ITSELF } from '@rapiq/core';
import type { GraphModel, SchemaModel } from '../../model/model';
import { checkArrayTarget, checkInteriorPath, checkPath } from '../../oracle/oracle';

function schema(name: string, input: Partial<SchemaModel> = {}) : SchemaModel {
    return {
        name,
        columns: ['id', 'name', 'secret', 'tags', 'meta'],
        relations: {},
        keyValue: [],
        strict: false,
        batched: false,
        allowed: {
            fields: undefined,
            filters: undefined,
            sorts: undefined,
        },
        fieldsDefault: undefined,
        relationsAllowed: undefined,
        relationsDefault: undefined,
        filtersRelations: undefined,
        arrays: undefined,
        mapping: {
            fields: {},
            filters: {},
            sorts: {},
            relations: {},
        },
        deny: {
            fields: [],
            filters: [],
            sorts: [],
            relations: [],
        },
        ...input,
    };
}

/**
 * s0 (root) -> owner: s1, items: s2, parent: s0 (self), attributes (key-value)
 * s1        -> parent: s0
 * s2        -> owner: s1
 */
function graph(overrides: Partial<Record<'s0' | 's1' | 's2', Partial<SchemaModel>>> = {}) : GraphModel {
    return {
        root: 's0',
        schemas: {
            s0: schema('s0', {
                relations: {
                    owner: 's1',
                    items: 's2',
                    parent: 's0',
                },
                keyValue: ['attributes'],
                ...overrides.s0,
            }),
            s1: schema('s1', { relations: { parent: 's0' }, ...overrides.s1 }),
            s2: schema('s2', { relations: { owner: 's1' }, ...overrides.s2 }),
        },
    };
}

describe('policy/oracle', () => {
    describe('relation hop', () => {
        it('permits a hop through a declared relation when nothing restricts it', () => {
            const model = graph();

            expect(checkPath(model, 'filters', 'owner.name').permitted).toBe(true);
            expect(checkPath(model, 'fields', 'items.owner.name').permitted).toBe(true);
            expect(checkPath(model, 'sorts', 'parent.name').permitted).toBe(true);
        });

        it('refuses a hop through a name that is no relation of the schema', () => {
            const model = graph();

            expect(checkPath(model, 'filters', 'realm.name').permitted).toBe(false);
            expect(checkPath(model, 'filters', 'meta.name').permitted).toBe(false);
            // s1 has no `items` relation
            expect(checkPath(model, 'filters', 'owner.items.name').permitted).toBe(false);
        });

        it('binds an undeclared name to the schema registered under it where relations are open', () => {
            expect(checkPath(graph(), 'fields', 's1.name').permitted).toBe(true);
            expect(checkPath(graph(), 'filters', 's2.owner.name').permitted).toBe(true);
            expect(checkPath(graph({ s0: { strict: true } }), 'fields', 's1.name').permitted).toBe(false);
            expect(checkPath(graph({ s0: { relationsAllowed: ['owner'] } }), 'sorts', 's1.name').permitted).toBe(false);
        });

        it('refuses a hop through a relation outside relations.allowed', () => {
            const model = graph({ s0: { relationsAllowed: ['items', 'attributes'] } });

            expect(checkPath(model, 'filters', 'owner.name').permitted).toBe(false);
            expect(checkPath(model, 'fields', 'owner.name').permitted).toBe(false);
            expect(checkPath(model, 'sorts', 'owner.name').permitted).toBe(false);
            expect(checkPath(model, 'filters', 'items.name').permitted).toBe(true);
        });

        it('lets filters.relations replace the relations allow-list for filters only', () => {
            const model = graph({ s0: { relationsAllowed: ['owner'], filtersRelations: ['items'] } });

            expect(checkPath(model, 'filters', 'owner.name').permitted).toBe(false);
            expect(checkPath(model, 'filters', 'items.name').permitted).toBe(true);
            expect(checkPath(model, 'fields', 'owner.name').permitted).toBe(true);
            expect(checkPath(model, 'sorts', 'items.name').permitted).toBe(false);
        });

        it('counts relations.default as allowed next to relations.allowed', () => {
            const model = graph({ s0: { relationsAllowed: ['owner'], relationsDefault: ['items'] } });

            expect(checkPath(model, 'sorts', 'items.name').permitted).toBe(true);
            expect(checkPath(model, 'filters', 'owner.name').permitted).toBe(true);
            expect(checkPath(model, 'filters', 'parent.name').permitted).toBe(false);
        });

        it('makes relations.default the allow-list when relations.allowed is undeclared', () => {
            const model = graph({ s0: { relationsDefault: ['items'] } });

            expect(checkPath(model, 'filters', 'items.name').permitted).toBe(true);
            expect(checkPath(model, 'filters', 'owner.name').permitted).toBe(false);
            expect(checkPath(model, 'relations', 'owner').permitted).toBe(false);
        });

        it('refuses every hop of a strict schema without any relation list', () => {
            const model = graph({ s0: { strict: true } });

            expect(checkPath(model, 'filters', 'owner.id').permitted).toBe(false);
            expect(checkPath(model, 'relations', 'owner').permitted).toBe(false);
        });

        it('refuses an empty relations.allowed even when not strict', () => {
            const model = graph({ s0: { relationsAllowed: [] } });

            expect(checkPath(model, 'filters', 'owner.id').permitted).toBe(false);
        });

        it('refuses a hop the relations hook denies, in every parameter', () => {
            const model = graph({ s0: { deny: { ...schema('s0').deny, relations: ['owner'] } } });

            expect(checkPath(model, 'filters', 'owner.id').permitted).toBe(false);
            expect(checkPath(model, 'fields', 'owner.id').permitted).toBe(false);
            expect(checkPath(model, 'sorts', 'owner.id').permitted).toBe(false);
            expect(checkPath(model, 'relations', 'owner').permitted).toBe(false);
            expect(checkPath(model, 'relations', 'items').permitted).toBe(true);
        });

        it('lets a default include bypass the relations hook, but not the allow-list', () => {
            const deny = {
                fields: [],
                filters: [],
                sorts: [],
                relations: ['items'],
            };
            const model = graph({ s0: { relationsDefault: ['items'], deny } });

            expect(checkPath(model, 'relations', 'items').permitted).toBe(false);
            expect(checkPath(model, 'relations', 'items', { defaulted: false }).permitted).toBe(false);
            expect(checkPath(model, 'relations', 'items', { defaulted: true }).permitted).toBe(true);
            // a client traversal of the same relation is still judged by the hook
            expect(checkPath(model, 'filters', 'items.id', { defaulted: true }).permitted).toBe(false);
            // the allow-list still applies to a defaulted include
            expect(checkPath(model, 'relations', 'owner', { defaulted: true }).permitted).toBe(false);
        });

        it('skips the relations hook for an implicit field below an untraversed default include', () => {
            const model = graph({
                s0: {
                    relationsDefault: ['items'],
                    deny: { ...schema('s0').deny, relations: ['items'] },
                },
                s2: {
                    allowed: { ...schema('s2').allowed, fields: ['id', 'secret'] },
                    deny: {
                        ...schema('s2').deny,
                        fields: ['secret'],
                        relations: ['owner'],
                    },
                },
            });

            expect(checkPath(model, 'fields', 'items.id').permitted).toBe(false);
            expect(checkPath(model, 'fields', 'items.id', { defaulted: true }).permitted).toBe(true);
            // the fields hook and the allow-list still judge the leaf
            expect(checkPath(model, 'fields', 'items.secret', { defaulted: true }).permitted).toBe(false);
            expect(checkPath(model, 'fields', 'items.name', { defaulted: true }).permitted).toBe(false);
            // only the first hop is the default include
            expect(checkPath(model, 'fields', 'items.owner.id', { defaulted: true }).permitted).toBe(false);
        });

        it('checks each hop of an include path in its own schema', () => {
            const model = graph({ s1: { relationsAllowed: [] } });

            expect(checkPath(model, 'relations', 'owner').permitted).toBe(true);
            expect(checkPath(model, 'relations', 'owner.parent').permitted).toBe(false);
            expect(checkPath(model, 'relations', 'items.owner').permitted).toBe(true);
            expect(checkPath(model, 'relations', 'items.owner.parent').permitted).toBe(false);
            expect(checkPath(model, 'relations', 'owner.nope').permitted).toBe(false);
        });

        it('lets an open schema include a relation it maps to no schema', () => {
            const model = graph({ s1: { strict: true } });

            // an undeclared allow-list permits every name; the level below
            // binds no schema, so nothing restricts it
            expect(checkPath(model, 'relations', 'nope').permitted).toBe(true);
            expect(checkPath(model, 'relations', 'items.nope').permitted).toBe(true);
            expect(checkPath(model, 'relations', 'nope.deep.x').permitted).toBe(true);
            // the relation gate of the schema it leaves still applies
            expect(checkPath(model, 'relations', 'owner.nope').permitted).toBe(false);
            expect(checkPath(graph({ s0: { relationsAllowed: ['items'] } }), 'relations', 'nope').permitted).toBe(false);
            expect(checkPath(graph({ s0: { deny: { ...schema('s0').deny, relations: ['nope'] } } }), 'relations', 'nope').permitted).toBe(false);
            // the name grammar applies at every level
            expect(checkPath(model, 'relations', '__proto__').permitted).toBe(false);
            expect(checkPath(model, 'relations', 'nope.__proto__').permitted).toBe(false);
            // a key-value relation is one only at the query root
            expect(checkPath(model, 'relations', 'parent.attributes').permitted).toBe(false);
        });

        it('judges a nested hop by the hook of the schema it leaves', () => {
            const model = graph({ s2: { deny: { ...schema('s2').deny, relations: ['owner'] } } });

            expect(checkPath(model, 'filters', 'owner.id').permitted).toBe(true);
            expect(checkPath(model, 'filters', 'items.owner.id').permitted).toBe(false);
        });
    });

    describe('leaf', () => {
        it('counts a fields default as allowed, and a default alone as the allow-list', () => {
            const both = graph({ s0: { allowed: { ...schema('s0').allowed, fields: ['id'] }, fieldsDefault: ['name'] } });
            const only = graph({ s0: { fieldsDefault: ['name'] } });

            expect(checkPath(both, 'fields', 'id').permitted).toBe(true);
            expect(checkPath(both, 'fields', 'name').permitted).toBe(true);
            expect(checkPath(both, 'fields', 'secret').permitted).toBe(false);
            expect(checkPath(only, 'fields', 'name').permitted).toBe(true);
            expect(checkPath(only, 'fields', 'secret').permitted).toBe(false);

            // the fields hook still judges a default name
            const denied = graph({ s0: { fieldsDefault: ['name'], deny: { ...schema('s0').deny, fields: ['name'] } } });

            expect(checkPath(denied, 'fields', 'name').permitted).toBe(false);
            // filters and sorts know no fields default
            expect(checkPath(only, 'filters', 'secret').permitted).toBe(true);
        });

        it('permits any column of an open schema and refuses it under strict', () => {
            expect(checkPath(graph(), 'sorts', 'secret').permitted).toBe(true);
            expect(checkPath(graph({ s0: { strict: true } }), 'sorts', 'secret').permitted).toBe(false);
        });

        it('permits only listed columns once an allow-list is declared', () => {
            const model = graph({
                s0: {
                    strict: true,
                    allowed: {
                        fields: ['id', 'name'],
                        filters: [],
                        sorts: undefined,
                    },
                },
            });

            expect(checkPath(model, 'fields', 'name').permitted).toBe(true);
            expect(checkPath(model, 'fields', 'secret').permitted).toBe(false);
            expect(checkPath(model, 'filters', 'id').permitted).toBe(false);
            expect(checkPath(model, 'sorts', 'id').permitted).toBe(false);
        });

        it('permits any identifier as a leaf of an open, non-strict parameter', () => {
            const model = graph();

            expect(checkPath(model, 'fields', 'nope').permitted).toBe(true);
            expect(checkPath(model, 'filters', 'owner').permitted).toBe(true);
            expect(checkPath(model, 'sorts', 'items').permitted).toBe(true);
            expect(checkPath(model, 'filters', 'owner.nope').permitted).toBe(true);
        });

        it('refuses a reserved name as a leaf or a relation segment, even on an open schema', () => {
            const model = graph();

            for (const parameter of ['fields', 'filters', 'sorts', 'relations'] as const) {
                expect(checkPath(model, parameter, 'constructor').permitted).toBe(false);
                expect(checkPath(model, parameter, 'owner.__proto__').permitted).toBe(false);
                expect(checkPath(model, parameter, 'prototype.id').permitted).toBe(false);
            }

            expect(checkArrayTarget(model, 'constructor').permitted).toBe(false);
            expect(checkInteriorPath(model, 'items', 'constructor').permitted).toBe(false);
        });

        it('refuses an unknown name under strict without an allow-list', () => {
            const model = graph({ s0: { strict: true, relationsAllowed: ['owner'] } });

            expect(checkPath(model, 'fields', 'nope').permitted).toBe(false);
            expect(checkPath(model, 'filters', 'nope').permitted).toBe(false);
            expect(checkPath(model, 'sorts', 'nope').permitted).toBe(false);
            // s1 is not strict: its open leaves stay open behind a permitted hop
            expect(checkPath(model, 'filters', 'owner.nope').permitted).toBe(true);
        });

        it('refuses a name outside a declared allow-list', () => {
            const model = graph({
                s0: {
                    allowed: {
                        fields: ['id'],
                        filters: ['id'],
                        sorts: ['id'],
                    },
                },
            });

            expect(checkPath(model, 'fields', 'nope').permitted).toBe(false);
            expect(checkPath(model, 'filters', 'name').permitted).toBe(false);
            expect(checkPath(model, 'sorts', 'owner').permitted).toBe(false);
            expect(checkPath(model, 'sorts', 'id').permitted).toBe(true);
        });

        it('refuses a malformed key or the ITSELF marker outside an interior', () => {
            const model = graph();

            expect(checkPath(model, 'filters', '').permitted).toBe(false);
            expect(checkPath(model, 'filters', 'a..b').permitted).toBe(false);
            expect(checkPath(model, 'fields', '1st').permitted).toBe(false);
            expect(checkPath(model, 'sorts', 'first-name').permitted).toBe(false);
            expect(checkPath(model, 'filters', ITSELF).permitted).toBe(false);
        });

        it('refuses a column the parameter hook denies, for that parameter only', () => {
            const model = graph({
                s0: {
                    deny: {
                        fields: ['secret'],
                        filters: [],
                        sorts: ['name'],
                        relations: [],
                    },
                },
            });

            expect(checkPath(model, 'fields', 'secret').permitted).toBe(false);
            expect(checkPath(model, 'filters', 'secret').permitted).toBe(true);
            expect(checkPath(model, 'sorts', 'name').permitted).toBe(false);
            expect(checkPath(model, 'fields', 'name').permitted).toBe(true);
        });

        it('checks a dotted leaf against the related schema', () => {
            const model = graph({
                s1: {
                    allowed: {
                        fields: undefined,
                        filters: ['id'],
                        sorts: undefined,
                    },
                    deny: {
                        fields: ['secret'],
                        filters: [],
                        sorts: [],
                        relations: [],
                    },
                },
            });

            expect(checkPath(model, 'filters', 'owner.id').permitted).toBe(true);
            expect(checkPath(model, 'filters', 'owner.name').permitted).toBe(false);
            expect(checkPath(model, 'fields', 'owner.secret').permitted).toBe(false);
            expect(checkPath(model, 'fields', 'secret').permitted).toBe(true);
        });

        it('treats relations.allowed and relations.default as the relations allow-list', () => {
            const model = graph({
                s0: {
                    strict: true,
                    relationsAllowed: ['owner'],
                    relationsDefault: ['items'],
                },
            });

            expect(checkPath(model, 'relations', 'owner').permitted).toBe(true);
            expect(checkPath(model, 'relations', 'items').permitted).toBe(true);
            expect(checkPath(model, 'relations', 'parent').permitted).toBe(false);
        });
    });

    describe('key-value relation', () => {
        it('permits a key of a permitted key-value relation in fields and filters', () => {
            const model = graph();

            expect(checkPath(model, 'fields', 'attributes.theme').permitted).toBe(true);
            expect(checkPath(model, 'filters', 'attributes.theme').permitted).toBe(true);
            expect(checkPath(model, 'fields', 'attributes.app.theme').permitted).toBe(true);
            expect(checkPath(model, 'filters', 'attributes.app.theme').permitted).toBe(true);
        });

        it('does not apply the column allow-list to a key', () => {
            const model = graph({
                s0: {
                    allowed: {
                        fields: ['id'],
                        filters: ['id'],
                        sorts: ['id'],
                    },
                },
            });

            expect(checkPath(model, 'fields', 'attributes.theme').permitted).toBe(true);
            expect(checkPath(model, 'filters', 'attributes.theme').permitted).toBe(true);
        });

        it('refuses a key when the key-value relation fails the hop rules', () => {
            const outside = graph({ s0: { relationsAllowed: ['owner'] } });

            expect(checkPath(outside, 'fields', 'attributes.theme').permitted).toBe(false);
            expect(checkPath(outside, 'filters', 'attributes.theme').permitted).toBe(false);

            const filtersOnly = graph({ s0: { relationsAllowed: ['attributes'], filtersRelations: [] } });

            expect(checkPath(filtersOnly, 'fields', 'attributes.theme').permitted).toBe(true);
            expect(checkPath(filtersOnly, 'filters', 'attributes.theme').permitted).toBe(false);

            const denied = graph({
                s0: {
                    deny: {
                        fields: [],
                        filters: [],
                        sorts: [],
                        relations: ['attributes'],
                    },
                },
            });

            expect(checkPath(denied, 'fields', 'attributes.theme').permitted).toBe(false);
            expect(checkPath(denied, 'relations', 'attributes').permitted).toBe(false);

            const strict = graph({ s0: { strict: true } });

            expect(checkPath(strict, 'filters', 'attributes.theme').permitted).toBe(false);
        });

        it('refuses a key with an invalid or reserved segment', () => {
            const model = graph();

            for (const key of ['__proto__', 'constructor', 'prototype', 'app.__proto__', 'app.constructor', '2fa', 'first-name', 'app..theme']) {
                expect(checkPath(model, 'fields', `attributes.${key}`).permitted).toBe(false);
                expect(checkPath(model, 'filters', `attributes.${key}`).permitted).toBe(false);
            }
        });

        it('refuses a key the parent hook of that parameter denies under its full name', () => {
            const model = graph({
                s0: {
                    deny: {
                        fields: ['attributes.theme'],
                        filters: ['attributes.app.theme'],
                        sorts: [],
                        relations: [],
                    },
                },
            });

            expect(checkPath(model, 'fields', 'attributes.theme').permitted).toBe(false);
            expect(checkPath(model, 'filters', 'attributes.theme').permitted).toBe(true);
            expect(checkPath(model, 'filters', 'attributes.app.theme').permitted).toBe(false);
            expect(checkPath(model, 'fields', 'attributes.app.theme').permitted).toBe(true);
        });

        it('never accepts the bare key-value name as a fields, filters or sorts key', () => {
            const model = graph();

            expect(checkPath(model, 'fields', 'attributes').permitted).toBe(false);
            expect(checkPath(model, 'filters', 'attributes').permitted).toBe(false);
            expect(checkPath(model, 'sorts', 'attributes').permitted).toBe(false);
        });

        it('refuses every sort at or below a key-value relation', () => {
            const model = graph();

            expect(checkPath(model, 'sorts', 'attributes.theme').permitted).toBe(false);
            expect(checkPath(model, 'sorts', 'attributes.app.theme').permitted).toBe(false);
        });

        it('permits the include of a key-value relation but no path below it', () => {
            const model = graph();

            expect(checkPath(model, 'relations', 'attributes').permitted).toBe(true);
            expect(checkPath(model, 'relations', 'attributes.theme').permitted).toBe(false);
        });

        it('refuses a key-value relation reached from a non-root schema', () => {
            // parent: s0 -> s0, so `parent` lands on the schema that declares
            // `attributes`, but s0 is not the root of the query there.
            const model = graph();

            expect(checkPath(model, 'fields', 'parent.attributes.theme').permitted).toBe(false);
            expect(checkPath(model, 'filters', 'parent.attributes.theme').permitted).toBe(false);
            expect(checkPath(model, 'sorts', 'parent.attributes').permitted).toBe(false);
            expect(checkPath(model, 'relations', 'parent.attributes').permitted).toBe(false);
            expect(checkPath(model, 'relations', 'owner.parent.attributes').permitted).toBe(false);
        });
    });

    describe('array targets', () => {
        it('checks a relation target by the hop rules and its interior in the target schema', () => {
            const model = graph({
                s0: { filtersRelations: ['items'] },
                s2: {
                    allowed: {
                        fields: undefined,
                        filters: ['id'],
                        sorts: undefined,
                    },
                },
            });

            expect(checkArrayTarget(model, 'items').permitted).toBe(true);
            expect(checkArrayTarget(model, 'owner').permitted).toBe(false);
            expect(checkInteriorPath(model, 'items', 'id').permitted).toBe(true);
            expect(checkInteriorPath(model, 'items', 'name').permitted).toBe(false);
            expect(checkInteriorPath(model, 'items', 'owner.name').permitted).toBe(true);
            expect(checkInteriorPath(model, 'owner', 'id').permitted).toBe(false);
        });

        it('lets a relation target interior reach no key-value relation, even on the root schema', () => {
            const model = graph();

            expect(checkArrayTarget(model, 'parent').permitted).toBe(true);
            expect(checkInteriorPath(model, 'parent', 'name').permitted).toBe(true);
            expect(checkInteriorPath(model, 'parent', 'attributes.theme').permitted).toBe(false);
        });

        it('refuses the bare key-value relation and its keys as array targets', () => {
            const model = graph();

            expect(checkArrayTarget(model, 'attributes').permitted).toBe(false);
            expect(checkArrayTarget(model, 'attributes.theme').permitted).toBe(false);
        });

        it('gives a column listed in arrays an opaque element interior', () => {
            const model = graph({ s0: { arrays: ['tags'] } });

            expect(checkArrayTarget(model, 'tags').permitted).toBe(true);
            expect(checkInteriorPath(model, 'tags', 'kind').permitted).toBe(true);
            expect(checkInteriorPath(model, 'tags', 'meta.kind').permitted).toBe(true);
            // an element path is never resolved against a relation
            expect(checkInteriorPath(model, 'tags', 'owner.nope').permitted).toBe(true);
            expect(checkInteriorPath(model, 'tags', '__proto__').permitted).toBe(false);
            expect(checkInteriorPath(model, 'tags', 'meta.constructor').permitted).toBe(false);
            expect(checkInteriorPath(model, 'tags', '1st').permitted).toBe(false);
        });

        it('gives any other column of an open schema a single-segment interior', () => {
            const model = graph();

            expect(checkArrayTarget(model, 'meta').permitted).toBe(true);
            expect(checkInteriorPath(model, 'meta', 'kind').permitted).toBe(true);
            expect(checkInteriorPath(model, 'meta', 'meta.kind').permitted).toBe(false);
            expect(checkInteriorPath(model, 'meta', '__proto__').permitted).toBe(false);
        });

        it('permits any non-relation target while arrays is undeclared and the schema not strict', () => {
            expect(checkArrayTarget(graph(), 'nope').permitted).toBe(true);
            expect(checkInteriorPath(graph(), 'nope', 'kind').permitted).toBe(true);
            expect(checkArrayTarget(graph({ s0: { strict: true } }), 'nope').permitted).toBe(false);
            expect(checkArrayTarget(graph({ s0: { arrays: ['tags'] } }), 'nope').permitted).toBe(false);
        });

        it('refuses a column outside a declared arrays list, and every column for arrays: []', () => {
            const listed = graph({ s0: { arrays: ['tags'] } });

            expect(checkArrayTarget(listed, 'meta').permitted).toBe(false);

            const empty = graph({ s0: { arrays: [] } });

            expect(checkArrayTarget(empty, 'tags').permitted).toBe(false);
            expect(checkArrayTarget(empty, 'id').permitted).toBe(false);
            expect(checkArrayTarget(empty, 'items').permitted).toBe(true);
        });

        it('refuses every column target of a strict schema without arrays', () => {
            const model = graph({
                s0: {
                    strict: true,
                    relationsAllowed: ['items'],
                    allowed: {
                        fields: undefined,
                        filters: ['tags'],
                        sorts: undefined,
                    },
                },
            });

            expect(checkArrayTarget(model, 'tags').permitted).toBe(false);
            expect(checkArrayTarget(model, 'items').permitted).toBe(true);
        });

        it('applies the filters allow-list and hook to a column target', () => {
            const model = graph({
                s0: {
                    arrays: ['tags', 'meta'],
                    allowed: {
                        fields: undefined,
                        filters: ['tags'],
                        sorts: undefined,
                    },
                    deny: {
                        fields: [],
                        filters: ['tags'],
                        sorts: [],
                        relations: [],
                    },
                },
            });

            expect(checkArrayTarget(model, 'tags').permitted).toBe(false);
            expect(checkArrayTarget(model, 'meta').permitted).toBe(false);
        });

        it('resolves a dotted target through the hops before the target', () => {
            const model = graph({ s2: { arrays: ['tags'] } });

            expect(checkArrayTarget(model, 'items.tags').permitted).toBe(true);
            expect(checkInteriorPath(model, 'items.tags', 'a.b').permitted).toBe(true);
            expect(checkArrayTarget(model, 'items.meta').permitted).toBe(false);
            expect(checkArrayTarget(model, 'items.owner').permitted).toBe(true);
            expect(checkArrayTarget(model, 'tags.meta').permitted).toBe(false);
        });
    });

    describe('nested array operators and ITSELF (review focus 2)', () => {
        it('nests a relation target inside a relation target', () => {
            const model = graph({
                s2: { relationsAllowed: [] },
                s1: { arrays: ['tags'] },
            });

            expect(checkArrayTarget(model, ['owner', 'parent']).permitted).toBe(true);
            expect(checkArrayTarget(model, ['items', 'owner']).permitted).toBe(false);
            expect(checkArrayTarget(model, ['owner', 'tags']).permitted).toBe(true);
            expect(checkInteriorPath(model, ['owner', 'tags'], 'x.y').permitted).toBe(true);
            expect(checkInteriorPath(model, ['owner', 'parent'], 'name').permitted).toBe(true);
        });

        it('keeps a nested target inside an element scope opaque', () => {
            const model = graph({ s0: { arrays: ['tags'] } });

            expect(checkArrayTarget(model, ['tags', 'meta']).permitted).toBe(true);
            expect(checkArrayTarget(model, ['tags', 'meta.kind']).permitted).toBe(true);
            expect(checkArrayTarget(model, ['tags', '__proto__']).permitted).toBe(false);
            expect(checkInteriorPath(model, ['tags', 'meta'], 'a.b').permitted).toBe(true);
            expect(checkInteriorPath(model, ['tags', 'meta'], 'prototype').permitted).toBe(false);
        });

        it('refuses a nested column target inside a single-segment interior', () => {
            const model = graph();

            expect(checkArrayTarget(model, ['meta', 'kind']).permitted).toBe(false);
            expect(checkArrayTarget(model, ['meta', 'owner']).permitted).toBe(false);
        });

        it('lets an ITSELF target stay in the scope it is in', () => {
            const model = graph({ s0: { arrays: ['tags'] } });

            expect(checkArrayTarget(model, ['tags', ITSELF]).permitted).toBe(true);
            expect(checkInteriorPath(model, ['tags', ITSELF], 'a.b').permitted).toBe(true);
            expect(checkArrayTarget(model, ['tags', ITSELF, ITSELF]).permitted).toBe(true);

            // arrays undeclared: `meta` is a single-segment interior
            const open = graph();

            expect(checkArrayTarget(open, ['meta', ITSELF]).permitted).toBe(true);
            expect(checkInteriorPath(open, ['meta', ITSELF], 'kind').permitted).toBe(true);
            expect(checkInteriorPath(open, ['meta', ITSELF], 'a.b').permitted).toBe(false);

            expect(checkArrayTarget(model, ['items', ITSELF]).permitted).toBe(true);
            expect(checkInteriorPath(model, ['items', ITSELF], 'name').permitted).toBe(true);
            expect(checkInteriorPath(model, ['items', ITSELF], 'nope.id').permitted).toBe(false);
        });

        it('accepts ITSELF as an interior key but never outside an interior', () => {
            const model = graph({ s0: { arrays: ['tags'] } });

            expect(checkInteriorPath(model, 'tags', ITSELF).permitted).toBe(true);
            expect(checkInteriorPath(graph(), 'meta', ITSELF).permitted).toBe(true);
            expect(checkArrayTarget(model, ITSELF).permitted).toBe(false);
            expect(checkArrayTarget(model, [ITSELF, 'tags']).permitted).toBe(false);
            expect(checkInteriorPath(model, 'tags', `a.${ITSELF}`).permitted).toBe(false);
        });

        it('refuses an interior below a refused target', () => {
            const model = graph({ s0: { arrays: [] } });

            expect(checkInteriorPath(model, 'tags', 'kind').permitted).toBe(false);
            expect(checkInteriorPath(model, ['tags', ITSELF], 'kind').permitted).toBe(false);
        });
    });

    it('reports a reason for every refusal', () => {
        const verdict = checkPath(graph(), 'sorts', 'attributes.theme');

        expect(verdict.permitted).toBe(false);
        expect(verdict.permitted ? '' : verdict.reason).not.toBe('');
    });
});
