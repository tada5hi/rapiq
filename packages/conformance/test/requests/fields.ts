/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { fc } from '@fast-check/vitest';
import { DEFAULT_ID } from '@rapiq/core';
import {
    ALIAS_POOL,
    COLUMN_POOL,
    PREFIX,
    RELATION_POOL,
    UNKNOWN,
    WILDCARD,
    WILDCARD_KEYS,
} from '../model/arbitrary';
import type { GraphModel, SchemaModel } from '../model/types';
import { rootOf, schemaAt } from '../model/types';
import { RESERVED_NAMES } from '../oracle/core';

export type FieldsRequest = {
    /** the wire input; absent when the client sends no fields parameter */
    fields?: unknown,
    /** the includes; absent when the client sends none */
    relations?: string[],
    /**
     * The canonical full paths the client names without `-`. Any other
     * name below a default include is one of the implicit projection,
     * which the include's bypass of the relations hook covers.
     */
    named: string[],
};

/** One name of the input: the relation group it is written under, the name as spelled, its modifier. */
type Entry = {
    group: string[],
    name: string,
    operator: '' | '+' | '-'
};

/**
 * Every wire form of the fields parameter: a comma string, an array, a
 * record keyed by relation (root names under DEFAULT_ID or the root
 * schema's name), a [root, record] tuple, a nested record.
 */
type Form = 'string' | 'array' | 'record' | 'named' | 'tuple' | 'nested';

/**
 * The canonical full path of an entry: each segment mapped once through
 * the fields mapping of its level, a dotted target split into hops; the
 * segments after a hop that binds no schema (a wildcard prefix) verbatim.
 * Undefined for an unknown relation group.
 */
function canonical(model: GraphModel, entry: Entry) : string | undefined {
    const segments = [...entry.group, ...entry.name.split('.')];
    const output : string[] = [];
    let schema : SchemaModel | undefined = rootOf(model);

    for (const [index, segment] of segments.entries()) {
        if (!schema) {
            if (index <= entry.group.length) {
                return undefined;
            }

            output.push(segment);

            continue;
        }

        const parts = (Object.hasOwn(schema.mapping.fields, segment) ? schema.mapping.fields[segment] as string : segment).split('.');

        output.push(...parts);
        schema = index < segments.length - 1 ? schemaAt(model, output) : schema;
    }

    return output.join('.');
}

/**
 * Names proposed at a level: pool columns, an unknown and a reserved
 * name, aliases, one-hop dotted names, the wildcard prefix and keys
 * below it. The level's allowed (or, open, declared) columns are
 * preferred, a wildcard entry standing for its prefix and keys.
 */
function name(model: GraphModel, group: string[]) : fc.Arbitrary<string> {
    const schema = schemaAt(model, group);
    const all = [
        ...COLUMN_POOL,
        UNKNOWN,
        RESERVED_NAMES[0] as string,
        ...ALIAS_POOL,
        ...Object.keys(schema?.mapping.fields ?? {}),
        ...RELATION_POOL.flatMap((relation) => ['id', 'secret', UNKNOWN, `${PREFIX}.secret`].map((leaf) => `${relation}.${leaf}`)),
        PREFIX,
        ...WILDCARD_KEYS.map((key) => `${PREFIX}.${key}`),
    ];
    const open = schema && typeof schema.allowed.fields === 'undefined' && typeof schema.fieldsDefault === 'undefined';
    const good = (open ? schema.columns : [...(schema?.allowed.fields ?? []), ...(schema?.fieldsDefault ?? [])])
        .flatMap((item) => (item === WILDCARD ? [PREFIX, `${PREFIX}.secret`, `${PREFIX}.app.theme`] : [item]));

    return fc.oneof(
        { arbitrary: fc.constantFrom(...all), weight: 2 },
        ...(good.length > 0 ? [{ arbitrary: fc.constantFrom(...good), weight: 3 }] : []),
    );
}

/** Groups: the root (weighted thrice), an unknown relation, relation paths, root aliases. */
function groups(model: GraphModel) : string[][] {
    return [
        [],
        [],
        [],
        [UNKNOWN],
        ...RELATION_POOL.flatMap((relation) => [[relation], ...RELATION_POOL.map((nested) => [relation, nested])]),
        ...Object.keys(rootOf(model).mapping.fields).map((alias) => [alias]),
    ];
}

function entry(model: GraphModel) : fc.Arbitrary<Entry> {
    return fc.constantFrom(...groups(model)).chain((group) => fc.record({
        group: fc.constant(group),
        name: name(model, group),
        operator: fc.constantFrom<Entry['operator']>('', '', '+', '-', '-'),
    }));
}

/**
 * The modifier sits on the leaf, after the last dot, where the parser
 * splits it off; a key below the wildcard prefix is one name, led by its
 * modifier (fields.md, Wildcards).
 */
function spell(path: string, operator: string) : string {
    const index = path.startsWith(`${PREFIX}.`) ? -1 : path.lastIndexOf('.');

    return `${path.substring(0, index + 1)}${operator}${path.substring(index + 1)}`;
}

function render(model: GraphModel, entries: Entry[], form: Form) : unknown {
    if (form === 'string' || form === 'array') {
        const paths = entries.map((item) => spell([...item.group, item.name].join('.'), item.operator));

        return form === 'string' ? paths.join(',') : paths;
    }

    const record : Record<string, unknown> = {};
    const rootNames : string[] = [];

    for (const item of entries) {
        const written = spell(item.name, item.operator);

        if (item.group.length === 0) {
            rootNames.push(written);

            continue;
        }

        // nested: { a: { b: [...] } } for a group a.b
        const keys = form === 'nested' ? item.group : [item.group.join('.')];
        let cursor = record;

        for (const key of keys.slice(0, -1)) {
            cursor[key] = Object.hasOwn(cursor, key) && !Array.isArray(cursor[key]) ? cursor[key] : {};
            cursor = cursor[key] as Record<string, unknown>;
        }

        const last = keys[keys.length - 1] as string;
        const list = Array.isArray(cursor[last]) ? cursor[last] as string[] : [];

        cursor[last] = [...list, written];
    }

    if (form === 'tuple') {
        return [rootNames, record];
    }

    if (rootNames.length > 0) {
        record[form === 'named' ? model.root : DEFAULT_ID] = rootNames;
    }

    return record;
}

/**
 * A fields parameter and the includes beside it: any wire form, `+`/`-`
 * modifiers, relation groups, aliases, unknown and
 * reserved names, sometimes no fields at all; the includes absent, or
 * the groups' paths plus random relation paths.
 */
export function fieldsRequest(model: GraphModel) : fc.Arbitrary<FieldsRequest> {
    const includes = [...RELATION_POOL, UNKNOWN, ...RELATION_POOL.flatMap((relation) => RELATION_POOL.map((nested) => `${relation}.${nested}`))];

    return fc.record({
        entries: fc.option(fc.array(entry(model), { maxLength: 6 }), { nil: undefined, freq: 4 }),
        form: fc.constantFrom<Form>('string', 'array', 'record', 'named', 'tuple', 'nested'),
        relations: fc.option(fc.tuple(fc.boolean(), fc.subarray(includes, { maxLength: 3 })), { nil: undefined }),
    }).map(({
        entries,
        form,
        relations,
    }) : FieldsRequest => {
        const output : FieldsRequest = { named: [] };

        if (entries) {
            output.fields = render(model, entries, form);

            for (const item of entries) {
                const path = canonical(model, item);
                // a dotted root name of a record or tuple form becomes a group below
                // the root key, so the name the parser addresses is not the one written.
                const addressed = form === 'string' || form === 'array' || item.group.length > 0 || !item.name.includes('.');

                if (typeof path !== 'undefined' && item.operator !== '-' && addressed) {
                    output.named.push(path);
                }
            }
        }

        if (relations) {
            const [withGroups, random] = relations;
            const named = withGroups && entries ? entries.filter((item) => item.group.length > 0).map((item) => item.group.join('.')) : [];

            output.relations = [...new Set([...named, ...random])];
        }

        return output;
    });
}
