/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ICondition,
    IFields,
    IPagination,
    IQuery,
    IQueryVisitor,
    ISorts,
} from '@rapiq/core';
import {
    AdapterError,
    FieldOperator,
    assertKeyUsage,
    isGroupedQuery,
} from '@rapiq/core';
import {
    claimKey,
    createKeyMounter,
    createKeyResolverRegistry,
    planKeyLoads,
} from './keys';
import type { FieldsVisitorOptions, FiltersVisitorOptions } from './parameter';
import {
    FieldsVisitor,
    FiltersVisitor,
    PaginationVisitor,
    RelationsVisitor,
    SortsVisitor,
    createFieldConditionRedactor,
    createFieldConditionStripper,
} from './parameter';
import { compileStrict } from './parameter/filters/strict';
import { CompiledQuery } from './query';
import type {
    ApplyOutput,
    Comparator,
    Predicate,
    Projector,
    QueryVisitorOptions,
    Slicer,
} from './types';

export class QueryVisitor<T = Record<string, any>> implements IQueryVisitor<CompiledQuery<T>> {
    protected options : QueryVisitorOptions;

    constructor(options: QueryVisitorOptions = {}) {
        this.options = options;
    }

    visitQuery(expr: IQuery) : CompiledQuery<T> {
        // the resolvers check their declarations against the others of
        // their schema: two key rows resolvers serving one name, say.
        const keyResolverRegistry = createKeyResolverRegistry({
            resolvers: this.options.keyResolvers,
            schema: this.options.schema,
            registry: this.options.registry,
        }, compileStrict);

        if (keyResolverRegistry) {
            assertKeyUsage(expr, (name) => keyResolverRegistry.resolve(name));
        }

        const relations = expr.relations.accept(new RelationsVisitor());

        let projector : Projector<T> | undefined;
        const hasPicks = expr.fields.value.some(
            (field) => field.operator !== FieldOperator.EXCLUDE,
        );
        // a field with a condition, or an internal one, needs the projector
        // even without a pick, to redact it out of the otherwise
        // untouched record.
        const hasConditions = expr.fields.value.some(
            (field) => !!field.condition || !!field.internal,
        );

        if (hasPicks || hasConditions) {
            projector = expr.fields.accept(new FieldsVisitor<T>({
                relations,
                filters: { caseSensitive: this.options.caseSensitive },
                ...(keyResolverRegistry ? { claimed: (name: string) => claimKey(keyResolverRegistry, name) } : {}),
            }));
        }

        // the loaded keys mount onto copies of the records before any
        // projection.
        const mounter = keyResolverRegistry ?
            createKeyMounter<T>(planKeyLoads(keyResolverRegistry, expr.fields.value, expr.relations.value)) :
            undefined;
        const fieldsProjector = projector;

        if (mounter) {
            projector = (input) => {
                const [output] = mounter.mount([input]);

                return fieldsProjector ? fieldsProjector(output as T) : output as T;
            };
        }

        let comparator : Comparator<T> | undefined;

        if (expr.sorts.value.length > 0) {
            comparator = expr.sorts.accept(new SortsVisitor<T>());
        }

        return new CompiledQuery<T>({
            predicate: expr.filters.accept(new FiltersVisitor({ caseSensitive: this.options.caseSensitive }, keyResolverRegistry)),
            comparator,
            projector,
            ...(mounter ? { mount: mounter.mount, mountAsync: mounter.mountAsync } : {}),
            ...(keyResolverRegistry ? { evaluate: keyResolverRegistry.evaluate } : {}),
            fieldsProjector,
            slicer: expr.pagination.accept(new PaginationVisitor()),
            pagination: {
                limit: expr.pagination.limit,
                offset: expr.pagination.offset,
            },
        });
    }
}

// -----------------------------------------------------------

export function compileQuery<T = Record<string, any>>(
    query: IQuery,
    options: QueryVisitorOptions = {},
) : CompiledQuery<T> {
    // a grouped query returns aggregated rows, never records.
    if (isGroupedQuery(query)) {
        throw AdapterError.featureUnsupported('groups');
    }

    return query.accept(new QueryVisitor<T>(options));
}

export function applyQuery<T = Record<string, any>>(
    query: IQuery,
    data: T[],
    options: QueryVisitorOptions = {},
) : ApplyOutput<T> {
    return compileQuery<T>(query, options).apply(data);
}

/**
 * Apply `query` like {@link applyQuery}, awaiting the key resolvers that
 * fetch or mount asynchronously (a remote source): see
 * `CompiledQuery.applyAsync`.
 */
export async function applyQueryAsync<T = Record<string, any>>(
    query: IQuery,
    data: T[],
    options: QueryVisitorOptions = {},
) : Promise<ApplyOutput<T>> {
    return compileQuery<T>(query, options).applyAsync(data);
}

export function compileFilters(
    input: ICondition,
    options: FiltersVisitorOptions = {},
) : Predicate {
    return new FiltersVisitor(options).compile(input);
}

export function compileSorts<T = Record<string, any>>(input: ISorts) : Comparator<T> {
    return input.accept(new SortsVisitor<T>());
}

export function compileFields<T = Record<string, any>>(
    input: IFields,
    options: FieldsVisitorOptions = {},
) : Projector<T> {
    return input.accept(new FieldsVisitor<T>(options));
}

export function compilePagination(input: IPagination) : Slicer {
    return input.accept(new PaginationVisitor());
}

/**
 * Compile the field conditions carried by a fields parameter
 * (`Field.condition`) into a redactor for a single record.
 *
 * A field with a condition is only visible on records satisfying it; on a
 * record that fails it, the key is omitted from the output. The condition
 * never removes the record itself. Records with nothing to hide are
 * returned by reference; otherwise a shallow redacted copy is built along
 * the affected path. The input is never mutated.
 *
 * `@rapiq/adapter-memory`'s own projector applies this automatically. It is
 * exported for `@rapiq/adapter-sql` / `@rapiq/adapter-typeorm` consumers, which project
 * the column unconditionally (a selection must stay a bare column for
 * entity hydration) and therefore have to apply the conditions after the
 * fetch. See {@link applyFieldConditions} for the array form.
 */
export function compileFieldConditions<T = Record<string, any>>(
    input: IFields,
    options: FiltersVisitorOptions = {},
) : Projector<T> {
    const redactor = createFieldConditionRedactor<T>(input.value, options);

    return redactor || ((record) => record);
}

/**
 * Apply the field conditions carried by a fields parameter
 * (`Field.condition`) to already-fetched records.
 *
 * Returns a new array; each record is either passed through by reference
 * (nothing to hide) or replaced by a redacted copy with the failing keys
 * omitted. No record is ever removed and the input is never mutated.
 *
 * ```ts
 * const entities = await queryBuilder.getMany();
 * const output = applyFieldConditions(query.fields, entities);
 * ```
 */
export function applyFieldConditions<T = Record<string, any>>(
    input: IFields,
    data: T[],
    options: FiltersVisitorOptions = {},
) : T[] {
    const redactor = createFieldConditionRedactor<T>(input.value, options);

    if (!redactor) {
        return [...data];
    }

    return data.map(redactor);
}

/**
 * {@link applyFieldConditions} in place: removes from the given records
 * themselves (and their related records, a to-many relation's elements
 * each judged on its own) the properties the field conditions deny,
 * every internal field, and the entries of mounted maps a condition or a
 * name suffix condition hides. A record keeps its identity and
 * prototype (an entity class instance stays one), and no record is
 * removed. Every verdict is read before anything is removed, so a
 * removal never changes another verdict; an object two records share
 * loses whatever any of them denies.
 *
 * ```ts
 * const entities = await queryBuilder.getMany();
 * redactFieldConditions(query.fields, entities);
 * ```
 */
export function redactFieldConditions(
    input: IFields,
    data: unknown[],
    options: FiltersVisitorOptions = {},
) : void {
    const stripper = createFieldConditionStripper(input.value, options);

    if (stripper) {
        stripper(data);
    }
}
