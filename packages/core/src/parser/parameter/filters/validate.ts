/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { arrayToPath } from 'pathtrace';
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
import {
    FilterCompoundOperator,
    FilterFieldOperator,
    castFilterValue,
    stringifyFieldType,
} from '../../../schema';
import type {
    FieldTypeNormalized,
    FilterValueCastOptions,
    FiltersSchema,
    ResolutionScope,
} from '../../../schema';
import { isPromiseLike, toIssuePath } from '../../../utils';
import { Parameter } from '../../../constants';
import {
    ErrorCode,
    ErrorMessage,
    SchemaError,
    buildIssue,
} from '../../../errors';
import type { IssueInput } from '../../../errors';
import type { Issue } from '@ebec/core';

import { FILTER_OPERATOR_SEMANTICS } from '../../../parameter/filters/plan/constants';
import { FiltersParseError } from './error';
import type { FiltersResiduals } from './residual';
import type { FiltersValidationOptions } from './types';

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
 * Why a leaf is rejected: the issue code and message recorded, and the
 * error thrown (carrying that issue) where no trace is collected.
 */
type Rejection = {
    code: ErrorCode,
    message: string,
    error: (issues: Issue[]) => FiltersParseError,
};

function isThrowing(schemas: FiltersSchema[], options: FiltersValidationOptions) : boolean {
    return options.throwOnFailure ??
        schemas.some((item) => item.throwOnFailure ?? false);
}

/**
 * A leaf the schema validator declined, or whose value or operator its
 * declared field type refused.
 *
 * The hook is the filters counterpart of the fields/sorts/relations key
 * validators, so it fails the same way: nothing under a dropping policy (the
 * leaf is dropped, or replaced for a type refusal, see {@link castLeaf}, and
 * nothing will be raised), and `KEY_VALIDATE_REJECTED`
 * (or the type refusal's code) under `throwOnFailure`, recorded into the
 * trace when the parse collects one and thrown (carrying the same issue)
 * where it does not. A hook that means to drop a leaf silently under a
 * throwing schema returns a replacement condition instead of `undefined`.
 */
function rejectLeaf(
    leaf: IFilter<string, unknown>,
    schema: FiltersSchema | FiltersSchema[],
    options: FiltersValidationOptions,
    rejection: Rejection = {
        code: ErrorCode.KEY_VALIDATE_REJECTED,
        message: ErrorMessage.keyValidateRejected(leaf.field),
        error: (issues) => FiltersParseError.keyValidateRejected(leaf.field, issues),
    },
) : void {
    const schemas = Array.isArray(schema) ? schema : [schema];

    if (!isThrowing(schemas, options)) {
        return;
    }

    const issue : IssueInput = {
        code: rejection.code,
        parameter: Parameter.FILTERS,
        path: appendFilterPath(options.path ?? [], leaf.field),
        message: rejection.message,
    };

    if (options.issueCollector) {
        options.issueCollector.add(issue);

        return;
    }

    throw rejection.error([buildIssue(issue)]);
}

type FiltersScope = ResolutionScope<'filters', any>;

/**
 * Where a condition sits during validation: a schema position (the root,
 * or the interior of an `elemMatch` bound to a related schema) whose keys
 * resolve in `scope`, or the element of a JSON array column, owned by the
 * schema of that column under the owner-relative column path `prefix`.
 * Without a scope (a caller that passed none) the position's `schema`
 * judges every leaf as written.
 *
 * `base` is the absolute path of the position from the query root (`''`
 * for the root itself): the relation path of a relation interior, the
 * column path of an element. `parent` is the enclosing position, the one
 * a residual addressing fields outside this position is hoisted towards.
 */
type Position = {
    kind: 'schema',
    schema: FiltersSchema,
    scope?: FiltersScope,
    base: string,
    parent?: Position,
} | {
    kind: 'element',
    schema: FiltersSchema,
    /** the scope owning the column (undefined without a scope) */
    owner?: FiltersScope,
    /** the absolute path of the owner schema */
    ownerBase: string,
    prefix: string,
    base: string,
    parent?: Position,
};

/**
 * One hook judging a leaf: the filters schema whose hook it is, the leaf
 * as that hook sees it, and the absolute path the hook's field names are
 * relative to (`origin`).
 */
type View = {
    schema: FiltersSchema,
    leaf: IFilter,
    origin: string,
    /**
     * The hook belongs to an owner schema reached through a relation,
     * not to the parse's root: its preserved residual is recorded, so
     * relation pruning refuses the client leaf instead of raising a
     * server contradiction (see ./residual.ts).
     */
    owned: boolean,
};

/**
 * A conjunct of a replacement addressing only fields outside the leaf's
 * position, rewritten for the enclosing position `target` and attached
 * there next to the `elemMatch` leaf whose interior it left. `schema` is
 * the schema whose hook returned it: its failure policy governs the
 * rejection of a leaf the conjunct cannot leave (see {@link leave}).
 */
type Hoisted = {
    target: Position,
    condition: ICondition,
    schema: FiltersSchema,
};

type Result = {
    condition: ICondition | undefined,
    hoisted: Hoisted[],
};

const NOTHING : Result = { condition: undefined, hoisted: [] };

/**
 * What the hooks of a leaf settle to: the placed replacement, or the hook
 * whose replacement could not be placed.
 */
type Settled = Result | {
    rejected: View,
};

function joinPath(base: string, field: string) : string {
    if (!base || !field) {
        return base || field;
    }

    return `${base}.${field}`;
}

function relocate(leaf: IFilter, field: string) : IFilter {
    if (leaf.field === field) {
        return leaf;
    }

    return new Filter(leaf.operator, field, leaf.value, { preserved: leaf.preserved });
}

/**
 * The hooks judging a leaf, in call order. First the hook of the schema
 * owning the leaf's field, under the field relative to that schema (a
 * JSON array element under the column-prefixed path, a key below a
 * wildcard prefix under the full name). Then, for a leaf the root does not own, the root
 * schema's hook under the leaf's absolute path from the query root; the
 * element ITSELF there is the path of the position (the column of an
 * element, the relation of a relation interior).
 */
function viewsOf(leaf: IFilter, position: Position, root: FiltersScope | undefined) : View[] {
    let owner : View;
    let ownerScope : FiltersScope | undefined;

    if (position.kind === 'element') {
        const { prefix } = position;

        ownerScope = position.owner;
        owner = {
            schema: position.schema,
            leaf: relocate(leaf, leaf.field === ITSELF ? prefix : `${prefix}.${leaf.field}`),
            origin: position.ownerBase,
            owned: false,
        };
    } else if (!position.scope || leaf.field === ITSELF) {
        // the element ITSELF of a relation interior is the related record.
        ownerScope = position.scope;
        owner = {
            schema: position.schema,
            leaf,
            origin: position.base,
            owned: false,
        };
    } else {
        const found = position.scope.lookupOwner(leaf.field);

        ownerScope = found.scope;
        owner = {
            schema: found.scope.schema,
            leaf: relocate(leaf, found.name),
            origin: joinPath(position.base, arrayToPath(found.path)),
            owned: false,
        };
    }

    if (!root || !ownerScope || ownerScope === root) {
        return [owner];
    }

    owner.owned = true;

    const absolute = leaf.field === ITSELF ?
        position.base :
        joinPath(position.base, leaf.field);

    return [owner, {
        schema: root.schema,
        leaf: relocate(leaf, absolute),
        origin: '',
        owned: false,
    }];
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
            ...position,
            prefix: `${position.prefix}.${target}`,
            base: `${position.base}.${target}`,
            parent: position,
        };
    }

    if (!position.scope) {
        return position;
    }

    const owner = position.scope.lookupOwner(target);
    const ownerBase = joinPath(position.base, arrayToPath(owner.path));
    const base = joinPath(ownerBase, owner.name);
    const child = owner.scope.lookupRelation(owner.name);

    if (child) {
        return {
            kind: 'schema',
            schema: child.schema,
            scope: child,
            base,
            parent: position,
        };
    }

    return {
        kind: 'element',
        schema: owner.scope.schema,
        owner: owner.scope,
        ownerBase,
        prefix: owner.name,
        base,
        parent: position,
    };
}

/**
 * Whether the interior of an `elemMatch` on `target` is an array
 * element the position cannot tell apart from its own level: without a
 * scope, {@link interiorOf} keeps the position (its hooks judge the
 * interior as before), but no type of that level applies to an element.
 */
function isUnscopedElement(target: string, position: Position) : boolean {
    return target !== ITSELF && position.kind === 'schema' && !position.scope;
}

function containsLeaf(input: ICondition, leaf: IFilter) : boolean {
    if (input === leaf) {
        return true;
    }

    return isFilters(input) && input.value.some((child) => containsLeaf(child, leaf));
}

/**
 * The fields a replacement addresses at its own level, the hook's own
 * leaf skipped (an `elemMatch` interior is relative to its leaf, so it is
 * not descended). `null` stands for a custom condition, which is opaque.
 */
function collectFields(input: ICondition, leaf: IFilter, output: (string | null)[]) : void {
    if (input === leaf) {
        return;
    }

    if (isFilter(input)) {
        output.push(input.field);

        return;
    }

    if (isFilters(input)) {
        for (const child of input.value) {
            collectFields(child, leaf, output);
        }

        return;
    }

    output.push(null);
}

/**
 * The deepest position, from the leaf's position outwards, that a field
 * of a hook's replacement belongs to. The element ITSELF (and an opaque
 * custom condition, which cannot be rewritten) stays at the leaf's
 * position only where the hook speaks that position's coordinates:
 * inside an element, or as the hook of the position's own schema. A
 * field naming a position's own path (the column of an element, the
 * relation of an interior) is ambiguous between the position and its
 * record, and refused like a field the walk cannot place at all
 * (`undefined`).
 */
function levelOf(field: string | null, view: View, position: Position) : Position | undefined {
    const own = position.kind === 'element' || view.origin === position.base;

    if (field === ITSELF || field === null) {
        if (own && (field === ITSELF || position.kind === 'schema')) {
            return position;
        }

        return undefined;
    }

    const absolute = joinPath(view.origin, field);
    let current : Position | undefined = position;

    while (current) {
        if (!current.base || absolute.startsWith(`${current.base}.`)) {
            return current;
        }

        if (absolute === current.base) {
            break;
        }

        current = current.parent;
    }

    return undefined;
}

/**
 * The position a conjunct of a replacement is placed at: every field it
 * addresses must belong to the same one, and a conjunct carrying the
 * hook's own leaf stays at the leaf's position. `undefined` when a field
 * cannot be placed or the fields belong to different positions.
 */
function levelOfConjunct(input: ICondition, view: View, position: Position) : Position | undefined {
    const fields : (string | null)[] = [];

    collectFields(input, view.leaf, fields);

    let level : Position | undefined = containsLeaf(input, view.leaf) ? position : undefined;

    for (const field of fields) {
        const next = levelOf(field, view, position);

        if (!next || (level && next !== level)) {
            return undefined;
        }

        level = next;
    }

    return level ?? position;
}

/**
 * Rewrite a replacement (or conjunct) the hook of `view` returned into the
 * coordinates of `level`. The hook's own leaf goes back as the leaf it
 * stands for (`original`): only a NEW condition is rewritten.
 */
function relativize(
    input: ICondition,
    view: View,
    level: Position,
    original: IFilter,
) : ICondition {
    if (input === view.leaf) {
        return original;
    }

    if (isFilter(input)) {
        if (input.field === ITSELF) {
            return input;
        }

        const absolute = joinPath(view.origin, input.field);
        const field = level.base ? absolute.substring(level.base.length + 1) : absolute;

        if (field === input.field) {
            return input;
        }

        return new Filter(input.operator, field, input.value, { preserved: input.preserved });
    }

    if (isFilters(input)) {
        const conditions = input.value.map((child) => relativize(child, view, level, original));
        const unchanged = conditions.every((child, index) => child === input.value[index]);

        if (unchanged) {
            return input;
        }

        return new Filters(input.operator, conditions, { preserved: input.preserved });
    }

    return input;
}

/**
 * Place a hook's replacement at the leaf's position. A top-level conjunct
 * addressing only fields outside that position (a tenant residual on a
 * root field, returned for a leaf inside an `elemMatch`) is hoisted to
 * the deepest enclosing position it belongs to; what stays at the leaf's
 * position must not be empty. A replacement that cannot be placed (a
 * field the walk cannot place, a conjunct mixing fields of different
 * positions, or nothing left at the leaf's position) is `undefined`.
 */
function placeOutput(
    output: ICondition,
    view: View,
    position: Position,
    original: IFilter,
) : Result | undefined {
    if (output === view.leaf) {
        return { condition: original, hoisted: [] };
    }

    const conjuncts = isFilters(output) && output.operator === FilterCompoundOperator.AND ?
        output.value :
        [output];
    const levels : Position[] = [];

    for (const conjunct of conjuncts) {
        const level = levelOfConjunct(conjunct, view, position);

        if (!level) {
            return undefined;
        }

        levels.push(level);
    }

    const unsplit = levels.every((level) => level === position);

    if (unsplit) {
        return { condition: relativize(output, view, position, original), hoisted: [] };
    }

    const here : ICondition[] = [];
    const hoisted : Hoisted[] = [];

    for (const [index, conjunct] of conjuncts.entries()) {
        const level = levels[index]!;
        let condition = relativize(conjunct, view, level, original);

        // the conjuncts of a preserved compound stay preserved apart.
        if (output.preserved && !condition.preserved) {
            condition = preserve(condition);
        }

        if (level === position) {
            here.push(condition);
        } else {
            hoisted.push({
                target: level,
                condition,
                schema: view.schema,
            });
        }
    }

    if (here.length === 0) {
        return undefined;
    }

    return {
        condition: here.length === 1 ?
            here[0] :
            new Filters(FilterCompoundOperator.AND, here, { preserved: output.preserved }),
        hoisted,
    };
}

/**
 * Put `to` in place of every occurrence of the leaf `from` in `input`:
 * where the root hook returns the leaf, the owner hook's result stands
 * in for it.
 */
function substitute(input: ICondition, from: ICondition, to: ICondition) : ICondition {
    if (input === from) {
        return to;
    }

    if (!isFilters(input)) {
        return input;
    }

    const conditions = input.value.map((child) => substitute(child, from, to));
    const unchanged = conditions.every((child, index) => child === input.value[index]);

    if (unchanged) {
        return input;
    }

    return new Filters(input.operator, conditions, { preserved: input.preserved });
}

/**
 * Compose the replacements of the hooks that accepted a leaf (see
 * {@link viewsOf}), outside in: the root hook's replacement around the
 * owner hook's.
 *
 * A replacement that cannot be placed rejects the leaf, whichever hook
 * returned it: the client chooses how to spell a leaf (dotted or inside
 * an `elemMatch`), so that choice must not turn a request into a server
 * error. So does a root replacement that does not contain the leaf when
 * the owner hook replaced it: composing would drop the owner's
 * replacement, so the leaf fails closed instead.
 */
function settle(
    leaf: IFilter,
    position: Position,
    views: View[],
    outputs: ICondition[],
    residuals?: FiltersResiduals,
) : Settled {
    let condition : ICondition = leaf;
    const hoisted : Hoisted[] = [];

    for (const [index, view] of views.entries()) {
        const output = outputs[index]!;

        // an outer hook that does not hand the leaf back would silently
        // discard what an inner hook put in its place (a policy residual):
        // the query would be wider than the inner hook allowed.
        if (condition !== leaf && output !== view.leaf && !containsLeaf(output, view.leaf)) {
            return { rejected: view };
        }

        const placed = placeOutput(output, view, position, leaf);

        if (!placed) {
            return { rejected: view };
        }

        const replacement = placed.condition!;

        // only nodes the hook introduced are its residual: neither the leaf
        // itself nor the preserve() wrap a server-preserved leaf passes on.
        if (view.owned && residuals) {
            residuals.mark(replacement, leaf);

            for (const item of placed.hoisted) {
                residuals.mark(item.condition);
            }
        }

        condition = substitute(replacement, leaf, condition);
        hoisted.push(...placed.hoisted);
    }

    if (!leaf.preserved || condition === leaf) {
        return { condition, hoisted };
    }

    // The replacement stands in for the leaf, so it inherits
    // relation-pruning preservation.
    return {
        condition: preserve(condition),
        hoisted: hoisted.map((item) => ({
            ...item,
            condition: item.condition.preserved ? item.condition : preserve(item.condition),
        })),
    };
}

/**
 * Attach the conditions hoisted to `position` next to the leaf sitting
 * there (the `elemMatch` whose interior they left); the rest keeps
 * bubbling outwards.
 */
function attach(condition: ICondition, hoisted: Hoisted[], position: Position) : Result {
    const here = hoisted.filter((item) => item.target === position);

    if (here.length === 0) {
        return { condition, hoisted };
    }

    return {
        condition: new Filters(FilterCompoundOperator.AND, [
            condition,
            ...here.map((item) => item.condition),
        ]),
        hoisted: hoisted.filter((item) => item.target !== position),
    };
}

/**
 * Let what a leaf hoists leave its position. A residual hoisted out of an
 * `elemMatch` interior is ANDed next to that `elemMatch`, which is the
 * same condition only when every compound it leaves on the way (from the
 * leaf up to the interior's root: `conjunctive`) is an `and`. Out of an
 * `or` branch it would bind every other branch too, out of a `not` it
 * would escape the negation. Such a replacement cannot be placed, so it
 * rejects the leaf, under the failure policy of the hook that returned it.
 */
function leave(
    leaf: IFilter,
    result: Result,
    options: FiltersValidationOptions,
    conjunctive: boolean,
) : Result {
    if (conjunctive || result.hoisted.length === 0) {
        return result;
    }

    rejectLeaf(leaf, result.hoisted[0]!.schema, options);

    return NOTHING;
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
            base: '',
        };
    }

    return {
        kind: 'schema',
        schema,
        base: '',
    };
}

function nested(options: FiltersValidationOptions, field: string) : FiltersValidationOptions {
    return { ...options, path: appendFilterPath(options.path ?? [], field) };
}

function interiorCondition(input: IFilter) : ICondition | undefined {
    if (
        input.operator === FilterFieldOperator.ELEM_MATCH &&
        isCondition(input.value)
    ) {
        return input.value;
    }

    return undefined;
}

function withInterior(input: IFilter, interior: ICondition) : IFilter {
    if (interior === input.value) {
        return input;
    }

    return new Filter(input.operator, input.field, interior, { preserved: input.preserved });
}

/**
 * The type declared for a leaf's field, by the schema owning it (the
 * scope's lookup, see `ResolutionScope.fieldType`), with the schemas
 * whose failure policy governs a refusal (the owner and, for a leaf the
 * root does not own, the root: the strictest wins) and whether the
 * field compares case-sensitively (listed in the owner's
 * `caseSensitive` under its relative name, or the root's under its
 * absolute path). An element position and the element ITSELF are
 * untyped.
 */
function typeOfLeaf(leaf: IFilter, position: Position, root: FiltersScope | undefined) : {
    type: FieldTypeNormalized,
    schemas: FiltersSchema[],
    caseSensitive: boolean,
} | undefined {
    if (position.kind === 'element' || leaf.field === ITSELF) {
        return undefined;
    }

    if (!position.scope) {
        const type = position.schema.typeOf(leaf.field);

        return type && {
            type,
            schemas: [position.schema],
            caseSensitive: position.schema.caseSensitive.includes(leaf.field),
        };
    }

    const found = position.scope.lookupFieldType(leaf.field);

    if (!found) {
        return undefined;
    }

    const owner = found.scope.schema as FiltersSchema;
    const schemas = root && root.schema !== owner ? [owner, root.schema] : [owner];

    return {
        type: found.type,
        schemas,
        caseSensitive: owner.caseSensitive.includes(found.name) ||
            !!root?.schema.caseSensitive.includes(joinPath(position.base, leaf.field)),
    };
}

function isSameValue(a: unknown, b: unknown) : boolean {
    if (Array.isArray(a) && Array.isArray(b)) {
        return a.length === b.length && a.every((item, index) => Object.is(item, b[index]));
    }

    return Object.is(a, b);
}

type CastLeafResult = {
    leaf: IFilter,
    /** The leaf was put in place of a refused one: the client never wrote it, so no hook judges it. */
    synthesized?: boolean,
};

/**
 * The leaf a refused cast is replaced by where the policy drops, see
 * {@link castLeaf}.
 */
function replaceRefused(
    leaf: IFilter,
    type: FieldTypeNormalized,
    code: string,
    options: FilterValueCastOptions,
) : CastLeafResult {
    const semantics = Object.hasOwn(FILTER_OPERATOR_SEMANTICS, leaf.operator) ?
        FILTER_OPERATOR_SEMANTICS[leaf.operator as keyof typeof FILTER_OPERATOR_SEMANTICS] :
        undefined;

    if (
        code === ErrorCode.FILTER_VALUE_TYPE_INVALID &&
        semantics?.family === 'membership' &&
        Array.isArray(leaf.value)
    ) {
        const kept : unknown[] = [];

        for (const element of leaf.value) {
            const cast = castFilterValue(type, leaf.operator, [element], options);

            if (cast.success) {
                kept.push(...(cast.data as unknown[]));
            }
        }

        if (kept.length > 0) {
            return { leaf: new Filter(leaf.operator, leaf.field, kept, { preserved: leaf.preserved }) };
        }
    }

    const operator = semantics && 'complementOf' in semantics ?
        FilterFieldOperator.NOT_IN :
        FilterFieldOperator.IN;

    return {
        leaf: new Filter(operator, leaf.field, [], { preserved: leaf.preserved }),
        synthesized: true,
    };
}

/**
 * Cast the value of a leaf on a typed field (see {@link castFilterValue}),
 * before any hook sees it. A refused value or operator rejects the leaf:
 * it throws when the parse asks for it or when the schema declaring the
 * type or the root throws. When neither does, the leaf is replaced by
 * the answer its refused part has, since dropping it would widen an
 * `and` and narrow an `or`:
 *
 * - a membership list loses only its refused elements: no row holds
 *   them, so `in(age, [7, 'abc'])` reads `in(age, [7])` and
 *   `nin(age, [7, 'abc'])` reads `nin(age, [7])`;
 * - any other leaf matches no row as `in(field, [])`, or every row as
 *   `nin(field, [])` when its operator is a complement (`ne`, `nin`,
 *   the negated anchored operators): no row holds the value, and an
 *   operator the type refuses holds for no row, so its complement
 *   holds for every row.
 */
function castLeaf(
    leaf: IFilter,
    position: Position,
    options: FiltersValidationOptions,
    element: boolean,
) : CastLeafResult | undefined {
    const typed = element ? undefined : typeOfLeaf(leaf, position, options.scope);

    if (!typed) {
        return { leaf };
    }

    const {
        type,
        schemas,
        caseSensitive,
    } = typed;
    const castOptions : FilterValueCastOptions = {
        caseSensitive,
        native: options.native,
        strict: options.typesStrict,
    };
    const cast = castFilterValue(type, leaf.operator, leaf.value, castOptions);

    if (!cast.success) {
        const label = stringifyFieldType(type);

        rejectLeaf(leaf, schemas, options, cast.error.code === ErrorCode.FILTER_OPERATOR_TYPE_INVALID ?
            {
                code: cast.error.code,
                message: ErrorMessage.filterOperatorTypeInvalid(leaf.operator, leaf.field, label),
                error: (issues) => FiltersParseError.filterOperatorTypeInvalid(leaf.operator, leaf.field, label, issues),
            } :
            {
                code: cast.error.code,
                message: ErrorMessage.filterValueTypeInvalid(leaf.field, label),
                error: (issues) => FiltersParseError.filterValueTypeInvalid(leaf.field, label, issues),
            });

        if (isThrowing(schemas, options)) {
            return undefined;
        }

        return replaceRefused(leaf, type, cast.error.code, castOptions);
    }

    if (isSameValue(cast.data, leaf.value)) {
        return { leaf };
    }

    return { leaf: new Filter(leaf.operator, leaf.field, cast.data, { preserved: leaf.preserved }) };
}

function hooksOf(leaf: IFilter, position: Position, options: FiltersValidationOptions) : View[] {
    return viewsOf(leaf, position, options.scope)
        .filter((view) => view.schema.hasValidator());
}

function validateSync(
    input: ICondition,
    position: Position,
    context: unknown,
    options: FiltersValidationOptions,
    conjunctive: boolean,
    element: boolean = false,
) : Result {
    if (isFilter(input)) {
        let leaf = input;
        let hoisted : Hoisted[] = [];

        const value = interiorCondition(input);

        if (value) {
            const interior = validateSync(
                value,
                interiorOf(input.field, position),
                context,
                nested(options, input.field),
                true,
                element || isUnscopedElement(input.field, position),
            );

            if (!interior.condition) {
                return NOTHING;
            }

            leaf = withInterior(input, interior.condition);
            ({ hoisted } = interior);
        }

        const cast = castLeaf(leaf, position, options, element);

        if (!cast) {
            return NOTHING;
        }

        leaf = cast.leaf;

        if (cast.synthesized) {
            return leave(leaf, attach(leaf, hoisted, position), options, conjunctive);
        }

        const views = hooksOf(leaf, position, options);
        const outputs : ICondition[] = [];

        for (const view of views) {
            const output = view.schema.validate(view.leaf, context);

            if (isPromiseLike(output)) {
                void Promise.resolve(output).catch(() => undefined);

                throw SchemaError.validatorAsyncRequiresAsyncParser();
            }

            if (!output) {
                rejectLeaf(leaf, view.schema, options);

                return NOTHING;
            }

            outputs.push(output);
        }

        const settled = settle(leaf, position, views, outputs, options.residuals);

        if ('rejected' in settled) {
            rejectLeaf(leaf, settled.rejected.schema, options);

            return NOTHING;
        }

        return leave(leaf, attach(settled.condition!, [...hoisted, ...settled.hoisted], position), options, conjunctive);
    }

    if (!isFilters(input)) {
        return { condition: input, hoisted: [] };
    }

    const conditions : ICondition[] = [];
    const hoisted : Hoisted[] = [];
    const inner = conjunctive && input.operator === FilterCompoundOperator.AND;

    for (const child of input.value) {
        const validated = validateSync(child, position, context, options, inner, element);

        if (validated.condition) {
            conditions.push(validated.condition);
            hoisted.push(...validated.hoisted);
        }
    }

    return { condition: rebuild(input, conditions), hoisted };
}

async function validateAsync(
    input: ICondition,
    position: Position,
    context: unknown,
    options: FiltersValidationOptions,
    conjunctive: boolean,
    element: boolean = false,
) : Promise<Result> {
    if (isFilter(input)) {
        let leaf = input;
        let hoisted : Hoisted[] = [];

        const value = interiorCondition(input);

        if (value) {
            const interior = await validateAsync(
                value,
                interiorOf(input.field, position),
                context,
                nested(options, input.field),
                true,
                element || isUnscopedElement(input.field, position),
            );

            if (!interior.condition) {
                return NOTHING;
            }

            leaf = withInterior(input, interior.condition);
            ({ hoisted } = interior);
        }

        const cast = castLeaf(leaf, position, options, element);

        if (!cast) {
            return NOTHING;
        }

        leaf = cast.leaf;

        if (cast.synthesized) {
            return leave(leaf, attach(leaf, hoisted, position), options, conjunctive);
        }

        const views = hooksOf(leaf, position, options);
        const outputs : ICondition[] = [];

        for (const view of views) {
            const output = await view.schema.validate(view.leaf, context);

            if (!output) {
                rejectLeaf(leaf, view.schema, options);

                return NOTHING;
            }

            outputs.push(output);
        }

        const settled = settle(leaf, position, views, outputs, options.residuals);

        if ('rejected' in settled) {
            rejectLeaf(leaf, settled.rejected.schema, options);

            return NOTHING;
        }

        return leave(leaf, attach(settled.condition!, [...hoisted, ...settled.hoisted], position), options, conjunctive);
    }

    if (!isFilters(input)) {
        return { condition: input, hoisted: [] };
    }

    const conditions : ICondition[] = [];
    const hoisted : Hoisted[] = [];
    const inner = conjunctive && input.operator === FilterCompoundOperator.AND;

    for (const child of input.value) {
        const validated = await validateAsync(child, position, context, options, inner, element);

        if (validated.condition) {
            conditions.push(validated.condition);
            hoisted.push(...validated.hoisted);
        }
    }

    return { condition: rebuild(input, conditions), hoisted };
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
 * With `options.scope` (the `schema` argument is then ignored: the
 * scope's schema is the root), every leaf is judged by up to two hooks,
 * and must pass both. First the hook of the schema that owns its field,
 * under the field relative to that schema: `realm.secret` reaches the
 * realm schema's hook as `secret`, a leaf of an `elemMatch(realm, ...)`
 * interior likewise, a leaf of a JSON array column's element the hook of
 * the schema owning the column as `<column>.<key>` (the element ITSELF as
 * `<column>`), a key below a wildcard prefix the record's hook under the
 * full name.
 * Then, for a leaf the root schema does not own, the root schema's hook
 * under the leaf's absolute path (`realm.secret`, also inside
 * `elemMatch(realm, ...)`; the element ITSELF of an interior as the path
 * of the column or relation). The root hook's replacement wraps the
 * owner hook's: where the root returns the leaf, the owner's replacement
 * takes its place. A replacement is placed back at the leaf's position,
 * its fields re-prefixed (or, inside an element, re-relativized); a
 * top-level conjunct addressing only fields outside an `elemMatch`
 * interior is hoisted next to that `elemMatch` leaf, provided every
 * compound it leaves is an `and`. A replacement that cannot be placed
 * (one to hoist out of an `or` or a `not` included) rejects the leaf like
 * a hook returning `undefined`.
 * The judging schema's failure policy governs a rejection.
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
    if (!options.scope && !schema.hasValidator() && !schema.types) {
        return input;
    }

    return validateSync(input, rootPosition(schema, options), context, options, true).condition;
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
    if (!options.scope && !schema.hasValidator() && !schema.types) {
        return input;
    }

    return (await validateAsync(input, rootPosition(schema, options), context, options, true)).condition;
}
