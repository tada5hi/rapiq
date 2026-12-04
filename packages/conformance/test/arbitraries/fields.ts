/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { fc } from '@fast-check/vitest';
import { DEFAULT_ID } from '@rapiq/core';
import type { GraphModel, SchemaModel } from '../model/model';
import {
    ALIAS_POOL,
    COLUMN_POOL,
    KEY_VALUE_KEY_POOL,
    KEY_VALUE_POOL,
    RELATION_POOL,
} from '../model/arbitrary';

const UNKNOWN = 'unknown';
const RESERVED = '__proto__';

type Operator = '' | '+' | '-';

/**
 * One name of the client's fields input: the relation group it is
 * written under (root: []) and the name as the client spells it
 * (possibly dotted, an alias or a key-value key).
 */
type Entry = {
    group: string[],
    name: string,
    operator: Operator,
};

export type FieldsInput = {
    /** the wire input; absent when the client sends no fields parameter */
    fields?: unknown,
    /** the includes; absent when the client sends none */
    relations?: string[],
    /**
     * The canonical (alias-free) full paths the client names without a
     * `-` modifier. A field below a default include that the client did
     * not name is one of the implicit projection, which the include's
     * bypass of the relations hook covers (relations.md, Default includes).
     */
    named: string[],
};

function unique(input: string[]) : string[] {
    return [...new Set(input)];
}

function related(model: GraphModel, schema: SchemaModel | undefined, name: string) : SchemaModel | undefined {
    if (!schema || !Object.hasOwn(schema.relations, name)) {
        return undefined;
    }

    return model.schemas[schema.relations[name] as string];
}

/**
 * The schema of a group (relation names as written), ignoring every
 * gate and alias.
 */
function schemaOf(model: GraphModel, group: string[]) : SchemaModel | undefined {
    let schema = model.schemas[model.root];

    for (const segment of group) {
        schema = related(model, schema, segment);
    }

    return schema;
}

/**
 * The parser maps each segment through the fields mapping of the scope
 * it sits in, one level deep (applyMapping), and splits a dotted target
 * into relation hops plus leaf. Returns the canonical full path, or
 * undefined when a hop binds no schema (the name cannot survive).
 */
function canonical(model: GraphModel, entry: Entry) : string | undefined {
    const root = model.schemas[model.root] as SchemaModel;
    const output : string[] = [];
    const segments = [...entry.group, ...entry.name.split('.')];
    let schema : SchemaModel | undefined = root;

    for (let index = 0; index < segments.length; index++) {
        const segment = segments[index] as string;

        if (!schema) {
            return undefined;
        }

        const mapped = Object.hasOwn(schema.mapping.fields, segment) ?
            schema.mapping.fields[segment] as string :
            segment;
        const parts = mapped.split('.');

        if (output.length === 0 && root.keyValue.includes(parts[0] as string)) {
            // everything after a key-value relation is its free-form key
            return [...output, ...parts, ...segments.slice(index + 1)].join('.');
        }

        const last = index === segments.length - 1;

        for (let position = 0; position < parts.length; position++) {
            const part = parts[position] as string;

            output.push(part);

            if (!last || position < parts.length - 1) {
                schema = related(model, schema, part);
            }
        }
    }

    return output.join('.');
}

/**
 * Names proposed at a level bound to `schema` (undefined: an unknown
 * relation): the column pool, an unknown and a reserved name, aliases,
 * one-hop dotted names, and at the root the key-value keys.
 */
function nameCandidates(schema: SchemaModel | undefined, root: boolean) : string[] {
    const output = [...COLUMN_POOL, UNKNOWN, RESERVED, ...ALIAS_POOL];

    for (const relation of RELATION_POOL) {
        output.push(`${relation}.id`, `${relation}.secret`, `${relation}.${UNKNOWN}`);
    }

    if (root) {
        for (const relation of KEY_VALUE_POOL) {
            output.push(relation, ...KEY_VALUE_KEY_POOL.map((key) => `${relation}.${key}`), `${relation}.${RESERVED}`);
        }
    }

    if (schema) {
        output.push(...Object.keys(schema.mapping.fields));
    }

    return unique(output);
}

/**
 * Names that resolve at the level: its allowed and default (or, open,
 * declared) columns, preferred so a run projects real fields.
 */
function preferred(schema: SchemaModel | undefined) : string[] {
    if (!schema) {
        return [];
    }

    if (
        typeof schema.allowed.fields === 'undefined' &&
        typeof schema.fieldsDefault === 'undefined'
    ) {
        return schema.columns;
    }

    return [...new Set([...(schema.allowed.fields ?? []), ...(schema.fieldsDefault ?? [])])];
}

function groupCandidates(model: GraphModel) : string[][] {
    const root = model.schemas[model.root] as SchemaModel;
    const output : string[][] = [[], [], [], [UNKNOWN]];

    for (const relation of RELATION_POOL) {
        output.push([relation]);

        for (const nested of RELATION_POOL) {
            output.push([relation, nested]);
        }
    }

    output.push(...KEY_VALUE_POOL.map((relation) => [relation]));
    // a fields alias as a group key lands inside a key-value relation
    // when it maps to one of its keys.
    output.push(...Object.keys(root.mapping.fields).map((alias) => [alias]));

    return output;
}

/**
 * The root's declared key-value names, bare and with each key: drawn
 * on their own at the root, since among the full candidate pool a bare
 * declared name is too rare for a default run to reach.
 */
function keyValueCandidates(model: GraphModel) : string[] {
    const root = model.schemas[model.root] as SchemaModel;

    return root.keyValue.flatMap((relation) => [
        relation,
        ...KEY_VALUE_KEY_POOL.map((key) => `${relation}.${key}`),
    ]);
}

function entry(model: GraphModel) : fc.Arbitrary<Entry> {
    const keyValue = keyValueCandidates(model);

    return fc.constantFrom(...groupCandidates(model)).chain((group) => {
        const schema = schemaOf(model, group);
        const all = group.length === 0 ?
            nameCandidates(schema, true) :
            nameCandidates(schema, false);
        const good = preferred(schema);
        const branches : fc.WeightedArbitrary<string>[] = [];

        if (good.length > 0) {
            branches.push({ arbitrary: fc.constantFrom(...good), weight: 3 });
        }

        branches.push({ arbitrary: fc.constantFrom(...all), weight: 2 });

        if (group.length === 0 && keyValue.length > 0) {
            branches.push({ arbitrary: fc.constantFrom(...keyValue), weight: 1 });
        }

        const name = fc.oneof(...branches);

        return fc.record({
            group: fc.constant(group),
            name,
            operator: fc.constantFrom<Operator>('', '', '+', '-', '-'),
        });
    });
}

/**
 * A name as a group lists it: the operator sits on the leaf, after the
 * last dot, where the parser splits it off.
 */
function written(entry: Entry) : string {
    const index = entry.name.lastIndexOf('.');

    return `${entry.name.substring(0, index + 1)}${entry.operator}${entry.name.substring(index + 1)}`;
}

/**
 * Does the parser address the entry as written? A dotted name in the
 * root list of a record or tuple form (keyed by DEFAULT_ID or the root
 * schema's name) becomes a group below that key, so the name is not the
 * one written: the group is dropped, or, keyed by the root schema's name
 * at an open relations level, read as a relation bound to the root schema
 * itself, which no default include ever names.
 */
function addressed(entry: Entry, form: Form) : boolean {
    if (form === 'string' || form === 'array') {
        return true;
    }

    return entry.group.length > 0 || !entry.name.includes('.');
}

/**
 * A flat key path as the array/string forms carry it: the operator
 * sits on the leaf, after the last dot, where the parser splits it off.
 */
function flat(entry: Entry) : string {
    const path = [...entry.group, entry.name].join('.');
    const index = path.lastIndexOf('.');

    return `${path.substring(0, index + 1)}${entry.operator}${path.substring(index + 1)}`;
}

type Form = 'string' | 'array' | 'record' | 'named' | 'tuple' | 'nested';

function grouped(entries: Entry[]) : Map<string, string[]> {
    const output = new Map<string, string[]>();

    for (const item of entries) {
        const key = item.group.join('.');
        const list = output.get(key) ?? [];

        list.push(written(item));
        output.set(key, list);
    }

    return output;
}

function render(model: GraphModel, entries: Entry[], form: Form) : unknown {
    if (form === 'string') {
        return entries.map(flat).join(',');
    }

    if (form === 'array') {
        return entries.map(flat);
    }

    const groups = grouped(entries);
    const rootNames = groups.get('') ?? [];

    groups.delete('');

    const record : Record<string, unknown> = {};

    for (const [key, names] of groups) {
        if (form === 'nested') {
            // { a: { b: [...] } } for a group a.b
            const segments = key.split('.');
            let cursor = record;

            for (const segment of segments.slice(0, -1)) {
                const next = Object.hasOwn(cursor, segment) && !Array.isArray(cursor[segment]) ?
                    cursor[segment] as Record<string, unknown> :
                    {};

                cursor[segment] = next;
                cursor = next;
            }

            cursor[segments[segments.length - 1] as string] = names;
        } else {
            record[key] = names;
        }
    }

    if (form === 'tuple') {
        return [rootNames, record];
    }

    if (rootNames.length > 0) {
        record[form === 'named' ? model.root : DEFAULT_ID] = rootNames;
    }

    return record;
}

function relationCandidates(model: GraphModel) : string[] {
    const root = model.schemas[model.root] as SchemaModel;
    const output : string[] = [...RELATION_POOL, ...KEY_VALUE_POOL, UNKNOWN, ...Object.keys(root.mapping.relations)];

    for (const relation of RELATION_POOL) {
        for (const nested of RELATION_POOL) {
            output.push(`${relation}.${nested}`);
        }
    }

    return output;
}

/**
 * A fields parameter (and the includes beside it) over `model`: every
 * wire form (comma string, array, record keyed by relation, by the
 * root schema's name or DEFAULT_ID, tuple, nested record), `+`/`-`
 * modifiers, relation groups, aliases, key-value keys, unknown and
 * reserved names, and sometimes no fields parameter at all. The
 * includes are absent, or name the groups the fields address plus
 * random relation paths.
 */
export function fieldsInput(model: GraphModel) : fc.Arbitrary<FieldsInput> {
    return fc.record({
        entries: fc.option(fc.array(entry(model), { maxLength: 6 }), { nil: undefined, freq: 4 }),
        form: fc.constantFrom<Form>('string', 'array', 'record', 'named', 'tuple', 'nested'),
        includes: fc.option(fc.tuple(
            fc.boolean(),
            fc.subarray(relationCandidates(model), { maxLength: 3 }),
        ), { nil: undefined }),
    }).map(({
        entries,
        form,
        includes,
    }) : FieldsInput => {
        const output : FieldsInput = { named: [] };

        if (typeof entries !== 'undefined') {
            output.fields = render(model, entries, form);

            for (const item of entries) {
                const path = canonical(model, item);

                if (typeof path !== 'undefined' && item.operator !== '-' && addressed(item, form)) {
                    output.named.push(path);
                }
            }
        }

        if (includes) {
            const [withGroups, random] = includes;
            const groups = withGroups && entries ?
                entries.filter((item) => item.group.length > 0).map((item) => item.group.join('.')) :
                [];

            output.relations = unique([...groups, ...random]);
        }

        return output;
    });
}
