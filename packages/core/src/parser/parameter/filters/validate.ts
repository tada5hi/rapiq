import type { FiltersValidationOptions, KeyedFiltersGate } from './types';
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
import type { FiltersSchema } from '../../../schema';
import type { ResolutionScope } from '../../../schema/resolver';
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
import { bindRelationKeysValidator } from '../validate';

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

/**
 * Bind the keyed-key gate of a filters parse (see
 * {@link FiltersValidationOptions.keyedGate}) for the root scope `scope`:
 * the fields hook of the schema declaring the keyed relations, with the
 * parse's `context`. Undefined when the scope's schema declares no keyed
 * relation or no fields hook. `sync` (a synchronous `parse()`) refuses a
 * hook answering with a Promise, as everywhere else.
 */
export function bindKeyedFiltersGate(
    scope: ResolutionScope<'filters', any>,
    context: unknown,
    options: { sync?: boolean } = {},
) : KeyedFiltersGate | undefined {
    const base = scope.keyedBase();

    if (!base) {
        return undefined;
    }

    const validate = bindRelationKeysValidator(base.fields, context, options);

    if (!validate) {
        return undefined;
    }

    return {
        isKeyed: (field) => {
            const index = field.indexOf('.');

            return index !== -1 && scope.isKeyedRelation(field.substring(0, index));
        },
        validate,
    };
}

/**
 * Whether the keyed gate refuses the root-level `leaf`: a leaf on a key
 * of a keyed relation the parent's fields hook does not accept. Answers a
 * Promise only for an async hook behind an async parse.
 */
function isKeyedLeafRefused(
    leaf: IFilter<string, unknown>,
    options: FiltersValidationOptions,
) : boolean | PromiseLike<boolean> {
    const gate = options.keyedGate;

    if (!gate || !gate.isKeyed(leaf.field)) {
        return false;
    }

    const kept = gate.validate([leaf.field]);

    if (isPromiseLike(kept)) {
        return Promise.resolve(kept).then((value) => !value.includes(leaf.field));
    }

    return !kept.includes(leaf.field);
}

/**
 * Apply a filter schema's leaf validator without flattening or otherwise
 * changing the compound tree. Returning `undefined` from the validator drops
 * only that leaf; replacement conditions (a leaf or a whole compound, e.g.
 * `and(<leaf>, <policy residual>)`) are inserted in the same position.
 * A compound whose every child is rejected is dropped entirely (`undefined`),
 * so callers fall back to the schema defaults instead of keeping a vacuous
 * node. An `elemMatch` leaf is validated inside-out: the interior condition
 * tree first (dropping the whole leaf when nothing survives), then the
 * rebuilt leaf itself.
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
    if (!schema.hasValidator() && !options.keyedGate) {
        return input;
    }

    if (isFilter(input)) {
        let leaf = input;

        const refused = isKeyedLeafRefused(input, options);

        if (isPromiseLike(refused)) {
            void Promise.resolve(refused).catch(() => undefined);

            throw SchemaError.validatorAsyncRequiresAsyncParser();
        }

        if (refused) {
            rejectLeaf(input, schema, options);

            return undefined;
        }

        if (!schema.hasValidator()) {
            return input;
        }

        if (
            input.operator === FilterFieldOperator.ELEM_MATCH &&
            isCondition(input.value)
        ) {
            // interior fields are relative to the element, never a key of
            // a keyed relation of the root (an array operator on one is
            // refused at resolution).
            const nestedOptions = {
                ...options,
                path: appendFilterPath(options.path ?? [], input.field),
                keyedGate: undefined,
            };
            const interior = applyFiltersSchemaValidation(input.value, schema, context, nestedOptions);

            if (!interior) {
                return undefined;
            }

            if (interior !== input.value) {
                leaf = new Filter(input.operator, input.field, interior, { preserved: input.preserved });
            }
        }

        const output = schema.validate(leaf, context);

        if (isPromiseLike(output)) {
            void Promise.resolve(output).catch(() => undefined);

            throw SchemaError.validatorAsyncRequiresAsyncParser();
        }

        if (!output) {
            rejectLeaf(leaf, schema, options);

            return undefined;
        }

        // The replacement stands in for the leaf, so it inherits
        // relation-pruning preservation.
        return leaf.preserved ? preserve(output) : output;
    }

    if (!isFilters(input)) {
        return input;
    }

    const conditions : ICondition[] = [];

    for (const child of input.value) {
        const validated = applyFiltersSchemaValidation(child, schema, context, options);

        if (validated) {
            conditions.push(validated);
        }
    }

    if (conditions.length === 0) {
        return undefined;
    }

    return new Filters(input.operator, conditions, { preserved: input.preserved });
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
    if (!schema.hasValidator() && !options.keyedGate) {
        return input;
    }

    if (isFilter(input)) {
        let leaf = input;

        if (await isKeyedLeafRefused(input, options)) {
            rejectLeaf(input, schema, options);

            return undefined;
        }

        if (!schema.hasValidator()) {
            return input;
        }

        if (
            input.operator === FilterFieldOperator.ELEM_MATCH &&
            isCondition(input.value)
        ) {
            // interior fields are relative to the element, never a key of
            // a keyed relation of the root (an array operator on one is
            // refused at resolution).
            const nestedOptions = {
                ...options,
                path: appendFilterPath(options.path ?? [], input.field),
                keyedGate: undefined,
            };
            const interior = await applyFiltersSchemaValidationAsync(input.value, schema, context, nestedOptions);

            if (!interior) {
                return undefined;
            }

            if (interior !== input.value) {
                leaf = new Filter(input.operator, input.field, interior, { preserved: input.preserved });
            }
        }

        const output = await schema.validate(leaf, context);

        if (!output) {
            rejectLeaf(leaf, schema, options);

            return undefined;
        }

        return leaf.preserved ? preserve(output) : output;
    }

    if (!isFilters(input)) {
        return input;
    }

    const conditions : ICondition[] = [];

    for (const child of input.value) {
        const validated = await applyFiltersSchemaValidationAsync(child, schema, context, options);

        if (validated) {
            conditions.push(validated);
        }
    }

    if (conditions.length === 0) {
        return undefined;
    }

    return new Filters(input.operator, conditions, { preserved: input.preserved });
}
