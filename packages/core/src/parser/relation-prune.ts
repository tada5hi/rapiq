/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { SchemaError } from '../errors';
import {
    Field,
    Fields,
    Filter,
    Filters,
    ITSELF,
    Relation,
    Relations,
    Sort,
    Sorts,
    isCondition,
    isFilter,
    isFilters,
} from '../parameter';
import type {
    ICondition,
    IFields,
    IFilters,
    IRelations,
    ISorts,
} from '../parameter';
import { FilterCompoundOperator, FilterFieldOperator } from '../schema';
import type { FiltersSchema, SortsSchema } from '../schema';
import { parseKey } from '../utils';
import type { IIssueCollector } from './issue';
import { buildFiltersDefaults } from './parameter/filters/validate';

/**
 * Every pass below always yields the tree that would execute, whether or not
 * the trace has already failed (`issueCollector.failed`): the index policies
 * judge that tree afterwards, and judging an unpruned one would report the
 * keys a rejected relation dragged along as violations of their own.
 *
 * What a failed trace does switch off is the one refusal pruning can raise. A
 * preserved condition over a rejected relation is a contradiction between two
 * validators and throws `SCHEMA_PRESERVED_CONDITION_PRUNED`; but a parse that
 * recorded a rejection is over and raises that rejection, so the tree it ends
 * with is never observed, and a structural conflict found while cleaning up
 * after a rejection must not displace the rejection itself. The contradiction
 * surfaces unchanged on the next request that violates nothing else.
 */

/**
 * The rejected relation governing a canonical relation/field path: the path
 * is the relation itself or lives underneath it.
 */
function matchRelationRejected(path: string, rejected: string[]) : string | undefined {
    return rejected.find(
        (name) => path === name || path.startsWith(`${name}.`),
    );
}

/**
 * Whether a canonical relation/field path is governed by a rejected relation —
 * the path is the relation itself or lives underneath it.
 */
export function isRelationRejected(path: string, rejected: string[]) : boolean {
    return typeof matchRelationRejected(path, rejected) !== 'undefined';
}

function joinPath(prefix: string, segment: string) : string {
    // the element ITSELF (a nested elemMatch on `$this`) addresses the
    // element the prefix already names: it adds no segment, so a leaf
    // below it keeps its absolute path through the relation.
    if (segment === ITSELF) {
        return prefix;
    }

    return prefix ? `${prefix}.${segment}` : segment;
}

/**
 * Drop every field whose canonical name traverses a rejected relation.
 */
export function pruneFieldsByRelations(
    fields: IFields,
    rejected: string[],
) : IFields {
    if (rejected.length === 0) {
        return fields;
    }

    return new Fields(
        fields.value
            .filter((field) => !isRelationRejected(field.name, rejected))
            // the visibility condition must survive the rebuild: dropping it
            // would turn a gated field into an ungated one.
            .map((field) => new Field(field.name, field.operator, field.condition)),
    );
}

/**
 * Drop every sort whose canonical name traverses a rejected relation. Falls back
 * to the schema `default` when pruning empties the parameter — mirroring the
 * parser, which re-applies defaults once relation gating removes every key.
 */
export function pruneSortsByRelations(
    sorts: ISorts,
    rejected: string[],
    schema?: SortsSchema,
) : ISorts {
    if (rejected.length === 0) {
        return sorts;
    }

    const value = sorts.value
        .filter((sort) => !isRelationRejected(sort.name, rejected))
        .map((sort) => new Sort(sort.name, sort.operator));

    if (value.length === 0 && schema) {
        return buildSortsDefaults(schema);
    }

    return new Sorts(value);
}

/**
 * Drop every relation at or below a rejected relation.
 */
export function pruneRelationsByRelations(
    relations: IRelations,
    rejected: string[],
) : IRelations {
    if (rejected.length === 0) {
        return relations;
    }

    return new Relations(
        relations.value
            .filter((relation) => !isRelationRejected(relation.name, rejected))
            .map((relation) => new Relation(relation.name, relation.keyValueGate)),
    );
}

/**
 * Prune a filter tree of every leaf traversing a rejected relation, collapsing
 * empty compounds (mirrors {@link applyFiltersSchemaValidation}). Interior
 * `elemMatch` conditions are addressed relative to the array element, so a
 * running `prefix` reconstructs their absolute path before matching. Falls back
 * to the schema `default` when pruning empties the parameter.
 *
 * A preserved condition is exempt from the drop, not from the gate: pruning
 * anything out of a preserved subtree returns a query the preserved condition
 * does not describe (wider under the `and(<leaf>, <scope>)` shape a filters
 * validator produces, narrower under an `or`), while keeping it would join a
 * relation the relations validator rejected. Neither outcome is correct, so the
 * contradiction between the two validators throws {@link SchemaError}
 * (`SCHEMA_PRESERVED_CONDITION_PRUNED`) instead of resolving it silently. The
 * decision is per node, not per operator: preservation says the condition
 * survives composition intact, and pruning is not asked to reason about which shapes
 * happen to fail open.
 */
export function pruneFiltersByRelations(
    filters: IFilters,
    rejected: string[],
    schema?: FiltersSchema,
    issueCollector?: IIssueCollector,
) : IFilters {
    if (rejected.length === 0) {
        return filters;
    }

    // the refusal is suppressed once the trace has failed: see the note at
    // the top of this module.
    const refuse = !issueCollector?.failed;

    const pruned = pruneCondition(filters, rejected, '', false, refuse);

    if (pruned && isFilters(pruned)) {
        return pruned;
    }

    let conditions : ICondition[];

    if (pruned) {
        conditions = [pruned];
    } else {
        conditions = schema ? buildFiltersDefaults(schema) : [];

        // The default is the server's own baseline and is exempt from the gate:
        // it is re-applied here un-pruned, even when it names a rejected
        // relation. A preserved default asserts the same must-survive contract as
        // a validator residual though, so it is checked: without this, the very
        // same default would throw or survive depending on whether the client
        // sent a filter of its own, which is what decides whether it was
        // materialized before this pass or after it.
        if (refuse) {
            for (const condition of conditions) {
                assertPreservedSurvivesPruning(condition, rejected);
            }
        }
    }

    return new Filters(FilterCompoundOperator.AND, conditions);
}

/**
 * Raise the preserved-condition contradiction for a condition that is kept rather
 * than pruned. The pruned copy is discarded: only the throw matters here.
 */
function assertPreservedSurvivesPruning(condition: ICondition, rejected: string[]) : void {
    pruneCondition(condition, rejected, '', false, true);
}

/**
 * Drop the condition at `field`, unless it is protected: a drop inside a preserved
 * subtree is the one case pruning must refuse rather than resolve. `refuse`
 * false drops it anyway, for a parse that is going to raise regardless.
 */
function dropUnlessPreserved(
    relation: string,
    field: string,
    preserved: boolean,
    refuse: boolean,
) : undefined {
    if (preserved && refuse) {
        throw SchemaError.preservedConditionPruned(relation, field);
    }

    return undefined;
}

function pruneCondition(
    node: ICondition,
    rejected: string[],
    prefix: string,
    preserved: boolean,
    refuse: boolean,
) : ICondition | undefined {
    // The marker protects the whole subtree it heads. `preserve()` sets it on
    // the built-in nodes and wraps anything else, but the marker itself is
    // part of ICondition, so a custom condition setting it is honoured too.
    const preserved2 = preserved || isConditionPreservedAtRoot(node);

    if (isFilter(node)) {
        const field = joinPath(prefix, node.field);
        const rejectedBy = matchRelationRejected(field, rejected);

        // Dropping a leaf drops everything addressed below it, so the refusal
        // is decided over the whole subtree rather than this node alone: an
        // interior condition (`elemMatch`, or any operator built the same way)
        // can carry the marker its parent does not.
        if (typeof rejectedBy === 'string') {
            return dropUnlessPreserved(
                rejectedBy,
                field,
                preserved2 || isConditionPreserved(node),
                refuse,
            );
        }

        // Descending is gated on the operator, not on the value shape: only
        // `elemMatch` is known to address its interior relative to the element,
        // which is what `field` becomes the prefix for.
        if (
            node.operator === FilterFieldOperator.ELEM_MATCH &&
            isCondition(node.value)
        ) {
            const interior = pruneCondition(node.value, rejected, field, preserved2, refuse);

            if (!interior) {
                return undefined;
            }

            if (interior !== node.value) {
                return new Filter(node.operator, node.field, interior, { preserved: node.preserved });
            }
        }

        return node;
    }

    if (!isFilters(node)) {
        return node;
    }

    const conditions : ICondition[] = [];

    for (const child of node.value) {
        const child2 = pruneCondition(child, rejected, prefix, preserved2, refuse);

        if (child2) {
            conditions.push(child2);
        }
    }

    if (conditions.length === 0) {
        return undefined;
    }

    return new Filters(node.operator, conditions, { preserved: node.preserved });
}

function isConditionPreservedAtRoot(node: ICondition) : boolean {
    return node.preserved === true;
}

function isConditionPreserved(node: ICondition) : boolean {
    if (isConditionPreservedAtRoot(node)) {
        return true;
    }

    if (isFilters(node)) {
        return node.value.some((child) => isConditionPreserved(child));
    }

    // A leaf value can be a condition in its own right, and it goes away with
    // the leaf. The addressing convention does not matter here: the question
    // is only whether anything below is marked.
    if (isFilter(node) && isCondition(node.value)) {
        return isConditionPreserved(node.value);
    }

    return false;
}

export function buildSortsDefaults(schema: SortsSchema) : Sorts {
    const output = new Sorts();

    if (!schema.default) {
        return output;
    }

    for (const [key, direction] of Object.entries(schema.default)) {
        const details = parseKey(key);
        const name = details.path ? `${details.path}.${details.name}` : details.name;

        output.value.push(new Sort(name, direction));
    }

    return output;
}

/**
 * @deprecated use {@link buildSortsDefaults}. Removed in 3.0.
 */
export const buildSortDefaults = buildSortsDefaults;
