/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { fc } from '@fast-check/vitest';
import type { GraphModel, Parameter, SchemaModel } from './model';

/*
 * The name pools are pairwise disjoint, so a mapping alias can never
 * shadow a column or relation, and a filters `arrays` column can never
 * be a declared relation (Schema.assertArrays and
 * FiltersSchema.assertArrays in @rapiq/core).
 */
export const COLUMN_POOL = ['id', 'name', 'secret', 'tags', 'meta'];
export const RELATION_POOL = ['owner', 'items', 'parent'];
export const KEY_VALUE_POOL = ['attributes', 'settings'];
export const KEY_VALUE_KEY_POOL = ['theme', 'app.theme'];
/** ordered: an alias only ever targets an alias before it, so chains stay acyclic */
export const ALIAS_POOL = ['x', 'y', 'alias'];

type Skeleton = {
    name: string,
    columns: string[],
    relations: Record<string, string>,
    keyValue: string[],
};

/**
 * `arbitrary` or undefined, drawn once in `freq` (fast-check's
 * default 5).
 */
function optional<T>(arbitrary: fc.Arbitrary<T>, freq = 5) : fc.Arbitrary<T | undefined> {
    return fc.option(arbitrary, { nil: undefined, freq });
}

function skeletons() : fc.Arbitrary<Skeleton[]> {
    return fc.integer({ min: 2, max: 4 }).chain((count) => {
        const names = Array.from({ length: count }, (_, index) => `s${index}`);

        return fc.tuple(...names.map((name, index) => fc.record({
            columns: fc.subarray(COLUMN_POOL.slice(1)),
            relations: fc.tuple(...RELATION_POOL.map(() => optional(fc.constantFrom(...names)))),
            keyValue: index === 0 ? fc.subarray(KEY_VALUE_POOL) : fc.constant([] as string[]),
        }).map((raw) : Skeleton => {
            const relations : Record<string, string> = {};

            RELATION_POOL.forEach((relation, position) => {
                const target = raw.relations[position];

                if (typeof target !== 'undefined') {
                    relations[relation] = target;
                }
            });

            return {
                name,
                columns: ['id', ...raw.columns],
                relations,
                keyValue: raw.keyValue,
            };
        })));
    });
}

/**
 * Non-alias targets a mapping alias of `parameter` may expand to: a name
 * of the schema itself, a dotted relation path one hop deep, or a
 * `<keyValue>.<key>` path (keyValue is only declared on the root).
 */
function mappingTargets(
    skeleton: Skeleton,
    parameter: Parameter,
    byName: Record<string, Skeleton>,
) : string[] {
    const output : string[] = [];

    if (parameter === 'relations') {
        output.push(...Object.keys(skeleton.relations), ...skeleton.keyValue);

        for (const [relation, target] of Object.entries(skeleton.relations)) {
            for (const nested of Object.keys(byName[target]?.relations ?? {})) {
                output.push(`${relation}.${nested}`);
            }
        }

        return output;
    }

    output.push(...skeleton.columns);

    for (const [relation, target] of Object.entries(skeleton.relations)) {
        for (const column of byName[target]?.columns ?? []) {
            output.push(`${relation}.${column}`);
        }
    }

    for (const relation of skeleton.keyValue) {
        for (const key of KEY_VALUE_KEY_POOL) {
            output.push(`${relation}.${key}`);
        }
    }

    return output;
}

function mapping(targets: string[]) : fc.Arbitrary<Record<string, string>> {
    return fc.tuple(...ALIAS_POOL.map((_, index) => {
        const candidates = [...ALIAS_POOL.slice(0, index), ...targets];

        if (candidates.length === 0) {
            return fc.constant(undefined);
        }

        // fast-check draws nil once in `freq`: half the aliases are declared.
        return fc.option(fc.constantFrom(...candidates), { nil: undefined, freq: 2 });
    })).map((picks) => {
        const output : Record<string, string> = {};

        ALIAS_POOL.forEach((alias, index) => {
            const target = picks[index];

            // an alias only chains onto an alias that is itself declared.
            if (ALIAS_POOL.includes(target as string) && !Object.hasOwn(output, target as string)) {
                return;
            }

            if (typeof target !== 'undefined') {
                output[alias] = target;
            }
        });

        return output;
    });
}

/**
 * The filters mapping: the aliases may also expand to a bare relation (an
 * array operator target), and a relation name may itself be an alias of
 * another relation, so an alias chain runs through a relation name and a
 * target mapped twice binds the wrong schema.
 */
function filtersMapping(
    skeleton: Skeleton,
    byName: Record<string, Skeleton>,
) : fc.Arbitrary<Record<string, string>> {
    const relations = Object.keys(skeleton.relations);
    const base = mapping([...mappingTargets(skeleton, 'filters', byName), ...relations]);

    if (relations.length < 2) {
        return base;
    }

    // [shadowed relation, its target, whether the first alias leads into it]
    const shadow = fc.option(
        fc.tuple(fc.constantFrom(...relations), fc.constantFrom(...relations), fc.boolean()),
        { nil: undefined, freq: 2 },
    );

    return fc.tuple(base, shadow).map(([output, pair]) => {
        if (!pair || pair[0] === pair[1]) {
            return output;
        }

        const [relation, target, chained] = pair;

        return {
            ...output,
            ...(chained ? { [ALIAS_POOL[0] as string]: relation } : {}),
            [relation]: target,
        };
    });
}

function schemaModel(
    skeleton: Skeleton,
    byName: Record<string, Skeleton>,
) : fc.Arbitrary<SchemaModel> {
    const relationLike = [...Object.keys(skeleton.relations), ...skeleton.keyValue];
    const keyValuePaths = skeleton.keyValue
        .flatMap((relation) => KEY_VALUE_KEY_POOL.map((key) => `${relation}.${key}`));
    // the root's filters hook judges every leaf under its full path, so it
    // may deny a column of a related schema (`realm.secret`) the related
    // schema's own hook accepts.
    const relatedPaths = skeleton.name === 's0' ?
        Object.entries(skeleton.relations).flatMap(
            ([relation, target]) => (byName[target]?.columns ?? []).map((column) => `${relation}.${column}`),
        ) :
        [];

    return fc.record({
        strict: fc.boolean(),
        batched: fc.boolean(),
        allowed: fc.record({
            // an open fields level (no allow-list, no default) is drawn
            // once in four, so the names only an open level lets through
            // (a bare key-value name) reach a default run.
            fields: optional(fc.subarray(skeleton.columns), 2),
            filters: optional(fc.subarray(skeleton.columns)),
            sorts: optional(fc.subarray(skeleton.columns)),
        }),
        fieldsDefault: optional(fc.subarray(skeleton.columns), 2),
        relationsAllowed: optional(fc.subarray(relationLike)),
        relationsDefault: optional(fc.subarray(relationLike)),
        filtersRelations: optional(fc.subarray(relationLike)),
        arrays: optional(fc.subarray(skeleton.columns)),
        mapping: fc.record({
            fields: mapping(mappingTargets(skeleton, 'fields', byName)),
            filters: filtersMapping(skeleton, byName),
            sorts: mapping(mappingTargets(skeleton, 'sorts', byName)),
            relations: mapping(mappingTargets(skeleton, 'relations', byName)),
        }),
        deny: fc.record({
            fields: fc.subarray([...skeleton.columns, ...keyValuePaths]),
            filters: fc.subarray([...skeleton.columns, ...keyValuePaths, ...relatedPaths]),
            sorts: fc.subarray(skeleton.columns),
            relations: fc.subarray(relationLike),
        }),
    }).map((raw) : SchemaModel => {
        let { relationsAllowed, relationsDefault } = raw;

        // a key-value relation must be permitted to be reachable at all.
        for (const relation of skeleton.keyValue) {
            if (relationsAllowed?.includes(relation) || relationsDefault?.includes(relation)) {
                continue;
            }

            if (relationsAllowed) {
                relationsAllowed = [...relationsAllowed, relation];
            } else {
                relationsDefault = [...(relationsDefault ?? []), relation];
            }
        }

        return {
            ...raw,
            name: skeleton.name,
            columns: skeleton.columns,
            relations: skeleton.relations,
            keyValue: skeleton.keyValue,
            relationsAllowed,
            relationsDefault,
        };
    });
}

/**
 * A random graph of 2 to 4 schemas ('s0' is the root). It never trips a
 * definition-time refusal of @rapiq/core, so building its registry
 * cannot throw.
 */
export function graphModel() : fc.Arbitrary<GraphModel> {
    return skeletons().chain((list) => {
        const byName : Record<string, Skeleton> = {};

        for (const skeleton of list) {
            byName[skeleton.name] = skeleton;
        }

        return fc.tuple(...list.map((skeleton) => schemaModel(skeleton, byName)))
            .map((schemas) : GraphModel => {
                const output : Record<string, SchemaModel> = {};

                for (const schema of schemas) {
                    output[schema.name] = schema;
                }

                return { root: 's0', schemas: output };
            });
    });
}
