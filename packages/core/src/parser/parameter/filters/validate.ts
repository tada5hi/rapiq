import type { FiltersValidationOptions } from './types';
/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Filter,
    Filters,
    ITSELF,
    isCondition,
    isFilter,
    isFilters,
    preserve,
} from '../../../parameter';
import type { ICondition, IFilter, IFilters } from '../../../parameter';
import { FilterFieldOperator } from '../../../schema';
import type { FiltersSchema, ResolutionScope } from '../../../schema';
import { toIssuePath } from '../../../utils';
import { Parameter } from '../../../constants';
import {
    ErrorCode,
    ErrorMessage,
    SchemaError,
    buildIssue,
} from '../../../errors';
import type { IssueInput } from '../../../errors';

import { FiltersParseError } from './error';
import { markOwnerResidual } from './residual';

function appendFilterPath(path: string[], field: string) : string[] {
    return field === ITSELF ? path : [...path, ...toIssuePath(field)];
}

/**
 * The conditions a parser falls back to when the input carries no
 * (surviving) filters — the schema `default`, or nothing.
 */
export function buildFiltersDefaults(schema: FiltersSchema) : ICondition[] {
    if (!schema.default) {
        return [];
    }

    if (Array.isArray(schema.default)) {
        return schema.default;
    }

    return [schema.default];
}

/**
 * A leaf the schema validator declined.
 *
 * The hook is the filters counterpart of the fields/sorts/relations key
 * validators, so it fails the same way: nothing under a dropping policy (the
 * leaf is dropped and nothing will be raised), and `KEY_VALIDATE_REJECTED`
 * under `throwOnFailure`, recorded into the trace when the parse collects one
 * and thrown (carrying the same issue) where it does not. A hook that means
 * to drop a leaf silently under a throwing schema returns a replacement
 * condition instead of `undefined`.
 */
function rejectLeaf(
    leaf: IFilter<string, unknown>,
    schema: FiltersSchema,
    options: FiltersValidationOptions,
) : void {
    const throwOnFailure = options.throwOnFailure ?? schema.throwOnFailure ?? false;

    if (!throwOnFailure) {
        return;
    }

    const issue : IssueInput = {
        code: ErrorCode.KEY_VALIDATE_REJECTED,
        parameter: Parameter.FILTERS,
        path: appendFilterPath(options.path ?? [], leaf.field),
        message: ErrorMessage.keyValidateRejected(leaf.field),
    };

    if (options.issueCollector) {
        options.issueCollector.add(issue);

        return;
    }

    throw FiltersParseError.keyValidateRejected(leaf.field, [buildIssue(issue)]);
}

function isPromiseLike(input: unknown) : input is PromiseLike<unknown> {
    return (
        input !== null &&
        (typeof input === 'object' || typeof input === 'function') &&
        'then' in input &&
        typeof input.then === 'function'
    );
}

type FiltersScope = ResolutionScope<'filters', any>;

/**
 * Where a condition sits during validation: a schema position (the root,
 * or the interior of an `elemMatch` bound to a related schema) whose keys
 * resolve in `scope`, or the element of a JSON array column, owned by the
 * schema of that column under the owner-relative column path `prefix`.
 * Without a scope (a caller that passed none) the position's `schema`
 * judges every leaf as written.
 */
type Position = {
    kind: 'schema',
    schema: FiltersSchema,
    scope?: FiltersScope,
} | {
    kind: 'element',
    schema: FiltersSchema,
    /** the scope owning the column (undefined without a scope) */
    owner?: FiltersScope,
    prefix: string,
};

/**
 * The hook that judges a leaf: the owner's filters schema, the leaf as
 * that hook sees it, and the inverse placing a replacement field back at
 * the leaf's position (`undefined` when the hook sees the leaf as is).
 */
type Dispatch = {
    schema: FiltersSchema,
    leaf: IFilter,
    place?: (field: string) => string | undefined,
    position: string,
    /**
     * The hook belongs to an owner schema reached through a relation,
     * not to the parse's root: its preserved residual is marked, so
     * relation pruning refuses the client leaf instead of raising a
     * server contradiction (see ./residual.ts).
     */
    owned: boolean,
    /** the leaf as it sits in the tree (before relocation) */
    original: IFilter,
};

function isOwned(root: FiltersScope | undefined, owner: FiltersScope | undefined) : boolean {
    return !!root && !!owner && owner !== root;
}

function relocate(leaf: IFilter, field: string) : IFilter {
    return new Filter(leaf.operator, field, leaf.value, { preserved: leaf.preserved });
}

function dispatch(leaf: IFilter, position: Position, root: FiltersScope | undefined) : Dispatch {
    if (position.kind === 'element') {
        const { prefix } = position;
        const field = leaf.field === ITSELF ? prefix : `${prefix}.${leaf.field}`;

        return {
            schema: position.schema,
            leaf: relocate(leaf, field),
            place: (next) => {
                // the element itself is spelled ITSELF: a condition on the
                // column path would silently turn into an element condition.
                if (next === ITSELF) {
                    return ITSELF;
                }

                if (next.startsWith(`${prefix}.`)) {
                    return next.substring(prefix.length + 1);
                }

                return undefined;
            },
            position: prefix,
            original: leaf,
            owned: isOwned(root, position.owner),
        };
    }

    // the element ITSELF of a relation interior is the related record.
    if (!position.scope || leaf.field === ITSELF) {
        return {
            schema: position.schema,
            leaf,
            position: '',
            original: leaf,
            owned: isOwned(root, position.scope),
        };
    }

    const owner = position.scope.lookupOwner(leaf.field);

    if (owner.path.length === 0) {
        return {
            schema: owner.scope.schema,
            leaf,
            position: '',
            original: leaf,
            owned: isOwned(root, owner.scope),
        };
    }

    const prefix = owner.path.join('.');

    return {
        schema: owner.scope.schema,
        leaf: relocate(leaf, owner.name),
        // ITSELF names no record at a schema position.
        place: (next) => (next === ITSELF ? undefined : `${prefix}.${next}`),
        position: prefix,
        original: leaf,
        owned: isOwned(root, owner.scope),
    };
}

/**
 * The position of the interior of an `elemMatch` on `target`: the
 * element ITSELF stays where it is, a relation binding a registered
 * schema opens a schema position, any other target the element of a
 * column owned by the schema that owns the target.
 */
function interiorOf(target: string, position: Position) : Position {
    if (target === ITSELF) {
        return position;
    }

    if (position.kind === 'element') {
        return {
            kind: 'element',
            schema: position.schema,
            owner: position.owner,
            prefix: `${position.prefix}.${target}`,
        };
    }

    if (!position.scope) {
        return position;
    }

    const owner = position.scope.lookupOwner(target);
    const child = owner.scope.lookupRelation(owner.name);

    if (child) {
        return {
            kind: 'schema',
            schema: child.schema,
            scope: child,
        };
    }

    return {
        kind: 'element',
        schema: owner.scope.schema,
        owner: owner.scope,
        prefix: owner.name,
    };
}

function place(input: ICondition, target: Dispatch) : ICondition {
    // the hook's own leaf returned inside a compound (`and(filter,
    // residual)`) goes back as the leaf it stands for: only a NEW
    // condition is placed (and possibly refused).
    if (input === target.leaf) {
        return target.original;
    }

    const fn = target.place;

    if (!fn) {
        return input;
    }

    if (isFilter(input)) {
        const field = fn(input.field);

        if (typeof field === 'undefined') {
            throw SchemaError.filterReplacementUnplaceable(input.field, target.position);
        }

        if (field === input.field) {
            return input;
        }

        return new Filter(input.operator, field, input.value, { preserved: input.preserved });
    }

    if (isFilters(input)) {
        const conditions = input.value.map((child) => place(child, target));
        const unchanged = conditions.every((child, index) => child === input.value[index]);

        if (unchanged) {
            return input;
        }

        return new Filters(input.operator, conditions, { preserved: input.preserved });
    }

    // a custom condition is opaque: its fields cannot be re-prefixed.
    throw SchemaError.filterReplacementUnplaceable(input.operator, target.position);
}

function settle(
    leaf: IFilter,
    target: Dispatch,
    output: ICondition | undefined,
    options: FiltersValidationOptions,
) : ICondition | undefined {
    if (!output) {
        rejectLeaf(leaf, target.schema, options);

        return undefined;
    }

    if (output === target.leaf) {
        return leaf.preserved ? preserve(leaf) : leaf;
    }

    const placed = place(output, target);

    // The replacement stands in for the leaf, so it inherits
    // relation-pruning preservation.
    // only nodes the hook introduced are its residual: neither the leaf
    // itself nor the preserve() wrap a server-preserved leaf passes on.
    if (target.owned) {
        markOwnerResidual(placed, leaf);
    }

    return leaf.preserved ? preserve(placed) : placed;
}

function rebuild(input: IFilters, conditions: ICondition[]) : ICondition | undefined {
    if (conditions.length === 0) {
        return undefined;
    }

    const unchanged = conditions.length === input.value.length &&
        conditions.every((child, index) => child === input.value[index]);

    if (unchanged) {
        return input;
    }

    return new Filters(input.operator, conditions, { preserved: input.preserved });
}

function rootPosition(schema: FiltersSchema, options: FiltersValidationOptions) : Position {
    if (options.scope) {
        return {
            kind: 'schema',
            schema: options.scope.schema,
            scope: options.scope,
        };
    }

    return { kind: 'schema', schema };
}

function nested(options: FiltersValidationOptions, field: string) : FiltersValidationOptions {
    return { ...options, path: appendFilterPath(options.path ?? [], field) };
}

function validateSync(
    input: ICondition,
    position: Position,
    context: unknown,
    options: FiltersValidationOptions,
) : ICondition | undefined {
    if (isFilter(input)) {
        let leaf = input;

        if (
            input.operator === FilterFieldOperator.ELEM_MATCH &&
            isCondition(input.value)
        ) {
            const interior = validateSync(
                input.value,
                interiorOf(input.field, position),
                context,
                nested(options, input.field),
            );

            if (!interior) {
                return undefined;
            }

            if (interior !== input.value) {
                leaf = new Filter(input.operator, input.field, interior, { preserved: input.preserved });
            }
        }

        const target = dispatch(leaf, position, options.scope);

        if (!target.schema.hasValidator()) {
            return leaf;
        }

        const output = target.schema.validate(target.leaf, context);

        if (isPromiseLike(output)) {
            void Promise.resolve(output).catch(() => undefined);

            throw SchemaError.validatorAsyncRequiresAsyncParser();
        }

        return settle(leaf, target, output, options);
    }

    if (!isFilters(input)) {
        return input;
    }

    const conditions : ICondition[] = [];

    for (const child of input.value) {
        const validated = validateSync(child, position, context, options);

        if (validated) {
            conditions.push(validated);
        }
    }

    return rebuild(input, conditions);
}

async function validateAsync(
    input: ICondition,
    position: Position,
    context: unknown,
    options: FiltersValidationOptions,
) : Promise<ICondition | undefined> {
    if (isFilter(input)) {
        let leaf = input;

        if (
            input.operator === FilterFieldOperator.ELEM_MATCH &&
            isCondition(input.value)
        ) {
            const interior = await validateAsync(
                input.value,
                interiorOf(input.field, position),
                context,
                nested(options, input.field),
            );

            if (!interior) {
                return undefined;
            }

            if (interior !== input.value) {
                leaf = new Filter(input.operator, input.field, interior, { preserved: input.preserved });
            }
        }

        const target = dispatch(leaf, position, options.scope);

        if (!target.schema.hasValidator()) {
            return leaf;
        }

        const output = await target.schema.validate(target.leaf, context);

        return settle(leaf, target, output, options);
    }

    if (!isFilters(input)) {
        return input;
    }

    const conditions : ICondition[] = [];

    for (const child of input.value) {
        const validated = await validateAsync(child, position, context, options);

        if (validated) {
            conditions.push(validated);
        }
    }

    return rebuild(input, conditions);
}

/**
 * Apply the filters `validate` hooks without flattening or otherwise
 * changing the compound tree. Returning `undefined` from a hook drops
 * only that leaf; replacement conditions (a leaf or a whole compound, e.g.
 * `and(<leaf>, <policy residual>)`) are inserted in the same position.
 * A compound whose every child is rejected is dropped entirely (`undefined`),
 * so callers fall back to the schema defaults instead of keeping a vacuous
 * node. An `elemMatch` leaf is validated inside-out: the interior condition
 * tree first (dropping the whole leaf when nothing survives), then the
 * rebuilt leaf itself.
 *
 * With `options.scope`, each leaf goes to the hook of the schema that owns
 * its field, under the field relative to that schema: `realm.secret` to
 * the realm schema's hook as `secret`, a leaf of an `elemMatch(realm, ...)`
 * interior likewise, a leaf of a JSON array column's element to the hook
 * of the schema owning the column as `<column>.<key>`, and a key-value key
 * to the record's hook under the full name. A replacement is placed back
 * at the leaf's position, its fields re-prefixed (or, inside an element,
 * re-relativized); one that cannot be placed throws a `SchemaError`. The
 * owning filters schema's failure policy governs a rejection.
 */
export function applyFiltersSchemaValidation(
    input: IFilters,
    schema: FiltersSchema,
    context?: unknown,
    options?: FiltersValidationOptions,
) : IFilters | undefined;
export function applyFiltersSchemaValidation(
    input: ICondition,
    schema: FiltersSchema,
    context?: unknown,
    options?: FiltersValidationOptions,
) : ICondition | undefined;
export function applyFiltersSchemaValidation(
    input: ICondition,
    schema: FiltersSchema,
    context?: unknown,
    options: FiltersValidationOptions = {},
) : ICondition | undefined {
    if (!options.scope && !schema.hasValidator()) {
        return input;
    }

    return validateSync(input, rootPosition(schema, options), context, options);
}

/**
 * Async counterpart of {@link applyFiltersSchemaValidation}. Validators are
 * awaited sequentially so leaf order and observable execution order remain
 * identical to the synchronous traversal.
 */
export function applyFiltersSchemaValidationAsync(
    input: IFilters,
    schema: FiltersSchema,
    context?: unknown,
    options?: FiltersValidationOptions,
) : Promise<IFilters | undefined>;
export function applyFiltersSchemaValidationAsync(
    input: ICondition,
    schema: FiltersSchema,
    context?: unknown,
    options?: FiltersValidationOptions,
) : Promise<ICondition | undefined>;
export async function applyFiltersSchemaValidationAsync(
    input: ICondition,
    schema: FiltersSchema,
    context?: unknown,
    options: FiltersValidationOptions = {},
) : Promise<ICondition | undefined> {
    if (!options.scope && !schema.hasValidator()) {
        return input;
    }

    return validateAsync(input, rootPosition(schema, options), context, options);
}
