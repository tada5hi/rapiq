/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    ErrorMessage,
    SchemaError,
    buildIssue,
} from '../errors';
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
import { parseKey, toIssuePath } from '../utils';
import { Parameter } from '../constants';
import type { IIssueCollector } from './issue';
import { FiltersParseError } from './parameter/filters/error';
import type { FiltersResiduals } from './parameter/filters/residual';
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
            // the conditions must survive the rebuild: dropping one would
            // expose the values or keys it hides.
            .map((field) => new Field(
                field.name,
                field.operator,
                field.condition,
                field.nameSuffixCondition,
            )),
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
 *
 * Only a residual the server authored for the query root is such a
 * contradiction. A residual the filters hook of an owner schema (one reached
 * through a relation) attached to a client leaf sits under that relation, so
 * the client chose to traverse it: the leaf that brought it is refused as
 * client input with `KEY_PATH_NOT_ALLOWED` (unless the trace already failed,
 * e.g. on the relation rejection itself under a throwing policy), and
 * nothing is dropped silently. Which residuals an owner hook attached is
 * the record `residuals` the filters validation of the same parse kept
 * ({@link FiltersResiduals}); without it every residual is a root one.
 */
export function pruneFiltersByRelations(
    filters: IFilters,
    rejected: string[],
    schema?: FiltersSchema,
    issueCollector?: IIssueCollector,
    residuals?: FiltersResiduals,
) : IFilters {
    if (rejected.length === 0) {
        return filters;
    }

    // the refusal is suppressed once the trace has failed: see the note at
    // the top of this module.
    const refuse = !issueCollector?.failed;

    const pruned = pruneCondition(filters, {
        rejected,
        refuse,
        issueCollector,
        residuals,
    }, '', undefined);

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
    pruneCondition(condition, { rejected, refuse: true }, '', undefined);
}

/**
 * Who preserved a condition: the server for the query root, or the
 * filters hook of an owner schema reached through a relation.
 */
type PreservedOrigin = 'root' | 'owner';

type PruneContext = {
    rejected: string[],
    refuse: boolean,
    issueCollector?: IIssueCollector,
    residuals?: FiltersResiduals,
};

function mergeOrigin(
    a: PreservedOrigin | undefined,
    b: PreservedOrigin | undefined,
) : PreservedOrigin | undefined {
    if (a === 'root' || b === 'root') {
        return 'root';
    }

    return a ?? b;
}

function originAtRoot(node: ICondition, context: PruneContext) : PreservedOrigin | undefined {
    if (!isConditionPreservedAtRoot(node)) {
        return undefined;
    }

    return context.residuals?.has(node) ? 'owner' : 'root';
}

function carry<T extends ICondition>(from: ICondition, to: T, context: PruneContext) : T {
    return context.residuals ? context.residuals.carry(from, to) : to;
}

/**
 * Drop the condition at `field`, unless it is protected: a drop inside a
 * subtree a root residual preserved is the one case pruning must refuse
 * rather than resolve. `refuse` false drops it anyway, for a parse that is
 * going to raise regardless. A subtree only an owner residual preserved
 * refuses the client leaf instead (a parse error, under either policy),
 * unless the parse is going to raise regardless.
 */
function dropUnlessPreserved(
    relation: string,
    field: string,
    origin: PreservedOrigin | undefined,
    context: PruneContext,
) : undefined {
    if (origin === 'root' && context.refuse) {
        throw SchemaError.preservedConditionPruned(relation, field);
    }

    // a parse whose trace already failed (the relation rejection itself,
    // under a throwing policy) raises that rejection: refusing the leaf
    // again would report the same path twice.
    if (origin === 'owner' && context.refuse) {
        const issue = {
            code: ErrorCode.KEY_PATH_NOT_ALLOWED,
            parameter: Parameter.FILTERS,
            path: toIssuePath(relation),
            message: ErrorMessage.keyPathNotPermitted(relation),
        };

        if (!context.issueCollector) {
            throw FiltersParseError.keyPathNotPermitted(relation, [buildIssue(issue)]);
        }

        context.issueCollector.add(issue);
    }

    return undefined;
}

function pruneCondition(
    node: ICondition,
    context: PruneContext,
    prefix: string,
    preserved: PreservedOrigin | undefined,
) : ICondition | undefined {
    // The marker protects the whole subtree it heads. `preserve()` sets it on
    // the built-in nodes and wraps anything else, but the marker itself is
    // part of ICondition, so a custom condition setting it is honoured too.
    const preserved2 = mergeOrigin(preserved, originAtRoot(node, context));

    if (isFilter(node)) {
        const field = joinPath(prefix, node.field);
        const rejectedBy = matchRelationRejected(field, context.rejected);

        // Dropping a leaf drops everything addressed below it, so the refusal
        // is decided over the whole subtree rather than this node alone: an
        // interior condition (`elemMatch`, or any operator built the same way)
        // can carry the marker its parent does not.
        if (typeof rejectedBy === 'string') {
            return dropUnlessPreserved(
                rejectedBy,
                field,
                mergeOrigin(preserved2, preservedOrigin(node, context)),
                context,
            );
        }

        // Descending is gated on the operator, not on the value shape: only
        // `elemMatch` is known to address its interior relative to the element,
        // which is what `field` becomes the prefix for.
        if (
            node.operator === FilterFieldOperator.ELEM_MATCH &&
            isCondition(node.value)
        ) {
            const interior = pruneCondition(node.value, context, field, preserved2);

            if (!interior) {
                return undefined;
            }

            if (interior !== node.value) {
                return carry(
                    node,
                    new Filter(node.operator, node.field, interior, { preserved: node.preserved }),
                    context,
                );
            }
        }

        return node;
    }

    if (!isFilters(node)) {
        return node;
    }

    const conditions : ICondition[] = [];

    for (const child of node.value) {
        const child2 = pruneCondition(child, context, prefix, preserved2);

        if (child2) {
            conditions.push(child2);
        }
    }

    if (conditions.length === 0) {
        return undefined;
    }

    return carry(node, new Filters(node.operator, conditions, { preserved: node.preserved }), context);
}

function isConditionPreservedAtRoot(node: ICondition) : boolean {
    return node.preserved === true;
}

/**
 * The origin of every preserved node in the subtree (a root one wins).
 */
function preservedOrigin(node: ICondition, context: PruneContext) : PreservedOrigin | undefined {
    let output = originAtRoot(node, context);

    if (output === 'root') {
        return output;
    }

    if (isFilters(node)) {
        for (const child of node.value) {
            output = mergeOrigin(output, preservedOrigin(child, context));

            if (output === 'root') {
                return output;
            }
        }

        return output;
    }

    // A leaf value can be a condition in its own right, and it goes away with
    // the leaf. The addressing convention does not matter here: the question
    // is only whether anything below is marked.
    if (isFilter(node) && isCondition(node.value)) {
        return mergeOrigin(output, preservedOrigin(node.value, context));
    }

    return output;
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
