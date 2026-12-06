/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { fc } from '@fast-check/vitest';
import type { GraphModel, SchemaModel } from './types';

/*
 * The name pools are pairwise disjoint, so an alias never shadows a
 * column, and an `arrays` column is never a relation (both are
 * definition-time refusals of @rapiq/core).
 */
export const COLUMN_POOL = ['id', 'name', 'secret', 'tags', 'meta'];
export const RELATION_POOL = ['owner', 'items', 'parent'];
/** ordered: an alias only targets an alias before it, so chains stay acyclic */
export const ALIAS_POOL = ['x', 'y', 'alias'];
export const UNKNOWN = 'unknown';
/**
 * The one wildcard prefix, no column, relation or schema name, and its
 * allow-list entry (schemas.md, Wildcard entries).
 */
export const PREFIX = 'attributes';
export const WILDCARD = `${PREFIX}.*`;
/**
 * Keys below the prefix: dotted, free-form (digits, `-`, `:`), and some
 * outside that grammar. Expression keywords are left out: such a key
 * reads as the keyword in that dialect (schemas.md, Wildcard entries).
 */
export const WILDCARD_KEYS = ['secret', 'app.theme', 'app-theme', '2fa', 'oidc:sub', 'tags.0', '-x', 'x.', 'app.constructor'];

type Skeleton = Pick<SchemaModel, 'name' | 'columns' | 'relations'>;

function optional<T>(arbitrary: fc.Arbitrary<T>, freq = 5) : fc.Arbitrary<T | undefined> {
    return fc.option(arbitrary, { nil: undefined, freq });
}

/** 2 to 4 schemas 's0'..'s3' ('s0' is the root) with columns and relations, no policy yet. */
function skeletons() : fc.Arbitrary<Skeleton[]> {
    return fc.integer({ min: 2, max: 4 }).chain((count) => {
        const names = Array.from({ length: count }, (_, index) => `s${index}`);

        return fc.tuple(...names.map((name) => fc.record({
            columns: fc.subarray(COLUMN_POOL.slice(1)),
            targets: fc.tuple(...RELATION_POOL.map(() => optional(fc.constantFrom(...names)))),
        }).map(({
            columns,
            targets,
        }) : Skeleton => ({
            name,
            columns: ['id', ...columns],
            relations: Object.fromEntries(RELATION_POOL
                .map((relation, position) => [relation, targets[position]])
                .filter(([, target]) => typeof target !== 'undefined')),
        }))));
    });
}

/**
 * Up to three aliases onto `targets`, an alias chaining only onto an
 * alias declared before it.
 */
function mapping(targets: string[]) : fc.Arbitrary<Record<string, string>> {
    return fc.tuple(...ALIAS_POOL.map((_, index) => {
        const candidates = [...ALIAS_POOL.slice(0, index), ...targets];

        return candidates.length > 0 ?
            fc.option(fc.constantFrom(...candidates), { nil: undefined, freq: 2 }) :
            fc.constant(undefined);
    })).map((picks) => {
        const output : Record<string, string> = {};

        ALIAS_POOL.forEach((alias, index) => {
            const target = picks[index];

            if (typeof target !== 'undefined' && (!ALIAS_POOL.includes(target) || Object.hasOwn(output, target))) {
                output[alias] = target;
            }
        });

        return output;
    });
}

/**
 * Alias targets: own columns and one-hop relation columns; for
 * filters also a bare relation (an array operator target),
 * and a relation name may itself alias another relation, so a target
 * mapped twice binds the wrong schema.
 */
function mappings(skeleton: Skeleton, byName: Record<string, Skeleton>) {
    const relations = Object.keys(skeleton.relations);
    const targets = [
        ...skeleton.columns,
        ...Object.entries(skeleton.relations)
            .flatMap(([relation, target]) => (byName[target]?.columns ?? []).map((column) => `${relation}.${column}`)),
    ];
    const shadow = relations.length < 2 ?
        fc.constant(undefined) :
        optional(fc.tuple(fc.constantFrom(...relations), fc.constantFrom(...relations), fc.boolean()), 2);

    return fc.record({
        fields: mapping(targets),
        filters: fc.tuple(mapping([...targets, ...relations]), shadow).map(([output, pair]) => {
            if (!pair || pair[0] === pair[1]) {
                return output;
            }

            const [relation, target, chained] = pair;

            return {
                ...output,
                ...(chained ? { [ALIAS_POOL[0] as string]: relation } : {}),
                [relation]: target,
            };
        }),
    });
}

function schemaModel(skeleton: Skeleton, byName: Record<string, Skeleton>) : fc.Arbitrary<SchemaModel> {
    const relations = Object.keys(skeleton.relations);
    // the root's filters hook judges every leaf under its full path, so it
    // may deny a related column (`owner.secret`) the related hook accepts.
    const relatedPaths = skeleton.name !== 's0' ? [] : Object.entries(skeleton.relations)
        .flatMap(([relation, target]) => [...(byName[target]?.columns ?? []), `${PREFIX}.secret`].map((column) => `${relation}.${column}`));

    return fc.record({
        strict: fc.boolean(),
        batched: fc.boolean(),
        allowed: fc.record({
            // an open fields level is drawn once in four, so the names only
            // an open level lets through reach a default run.
            fields: optional(fc.subarray([...skeleton.columns, WILDCARD]), 2),
            filters: optional(fc.subarray([...skeleton.columns, WILDCARD])),
        }),
        fieldsDefault: optional(fc.subarray(skeleton.columns), 2),
        relationsAllowed: optional(fc.subarray(relations)),
        relationsDefault: optional(fc.subarray(relations)),
        filtersRelations: optional(fc.subarray(relations)),
        arrays: optional(fc.subarray(skeleton.columns)),
        mapping: mappings(skeleton, byName),
        deny: fc.record({
            // a whole-prefix read is judged under its wildcard entry, a key below the prefix under its full name.
            fields: fc.subarray([...skeleton.columns, WILDCARD, `${PREFIX}.secret`]),
            filters: fc.subarray([...skeleton.columns, `${PREFIX}.secret`, ...relatedPaths]),
            relations: fc.subarray(relations),
        }),
    }).map((raw) : SchemaModel => ({
        ...raw,
        ...skeleton,
    }));
}

/**
 * A random graph of 2 to 4 schemas ('s0' is the root) that never trips a
 * definition-time refusal of @rapiq/core.
 */
export function graphModel() : fc.Arbitrary<GraphModel> {
    return skeletons().chain((list) => {
        const byName = Object.fromEntries(list.map((skeleton) => [skeleton.name, skeleton]));

        return fc.tuple(...list.map((skeleton) => schemaModel(skeleton, byName)))
            .map((schemas) : GraphModel => ({
                root: 's0',
                schemas: Object.fromEntries(schemas.map((schema) => [schema.name, schema])),
            }));
    });
}
