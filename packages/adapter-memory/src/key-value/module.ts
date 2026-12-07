/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueLeafOperand } from '@rapiq/adapter-kit';
import {
    BaseKeyValueResolver,
    defineKeyValueSource,
    normalizeReference,
    planKeyValueLeaf,
    readKeyPath,
    refuseKeyValueOverlap,
    renderKeyValueLeaf,
} from '@rapiq/adapter-kit';
import type {
    ConditionPlan,
    IKeyResolver,
    KeyProjection,
    ObjectLiteral,
    SchemaKey,
} from '@rapiq/core';
import { assertKeyMountOverlap, isObject } from '@rapiq/core';
import { isValueEqual, normalizeValue, resolveProperty } from '../helpers';
import type { MemoryKeyContext, MemoryKeyFragment } from '../keys';
import type { Predicate } from '../types';
import type { KeyRowsLoad, KeyRowsResolverOptions } from './types';

/**
 * The brand of a key rows resolver, shared by every copy of the package.
 */
const KEY_ROWS_RESOLVER = Symbol.for('@rapiq/adapter-memory/key-rows-resolver');

/**
 * Whether `input` is a key rows resolver, of this or another copy of
 * the package.
 */
function isKeyRowsResolver(input: unknown) : input is KeyRowsResolver<any> {
    return isObject(input) && (input as Record<symbol, unknown>)[KEY_ROWS_RESOLVER] === true;
}

/**
 * An operand a row value is compared with: `fold` compares a string
 * case-insensitively, `admits` is the operand's own row condition.
 */
type OperandTest = {
    value: unknown,
    fold: boolean,
    admits?: Predicate,
};

/**
 * The text a side table would store a row value as: a string as it is,
 * a finite number, a bigint or a boolean as its string form (`30` as
 * `'30'`, as the default `encode` stores an operand); undefined for
 * anything else.
 */
function toStoredText(value: unknown) : string | undefined {
    if (typeof value === 'string') {
        return value;
    }

    if ((typeof value === 'number' && Number.isFinite(value)) || typeof value === 'bigint' || typeof value === 'boolean') {
        return String(value);
    }

    return undefined;
}

/**
 * Whether a row value equals an operand in its stored form: a string
 * operand (what `encode` stores) is compared with the text of the value,
 * so a row holding the number `30` matches `eq(key, 30)` and
 * `eq(key, '30')` alike; any other operand by value.
 */
function isStoredEqual(value: unknown, operand: OperandTest) : boolean {
    if (typeof operand.value !== 'string') {
        return isValueEqual(value, operand.value);
    }

    const text = toStoredText(value);

    if (typeof text === 'undefined') {
        return false;
    }

    return operand.fold ?
        text.toLowerCase() === operand.value.toLowerCase() :
        text === operand.value;
}

/**
 * A key resolver of `@rapiq/adapter-memory` over `(name, value)` rows
 * held in memory (see {@link keyRowsResolver}).
 */
export class KeyRowsResolver<
    ROW extends ObjectLiteral = ObjectLiteral,
> extends BaseKeyValueResolver<MemoryKeyContext, MemoryKeyFragment, KeyRowsLoad, ROW> {
    readonly [KEY_ROWS_RESOLVER] = true;

    readonly rows: ROW[];

    readonly foreignKey: string;

    readonly reference: string;

    constructor(options: KeyRowsResolverOptions<ROW>) {
        super(defineKeyValueSource(options));

        this.rows = options.rows;
        this.foreignKey = options.foreignKey;
        this.reference = options.reference || 'id';
    }

    /**
     * Refuse a resolver serving a name another key rows resolver of its
     * schema serves (`featureUnsupported('key-value:overlap')`).
     */
    validate(resolvers: readonly IKeyResolver<MemoryKeyContext, any, any, any>[]) : void {
        assertKeyMountOverlap([
            this.source.mount,
            ...resolvers
                .filter((other) => other !== this && isKeyRowsResolver(other))
                .map((other) => (other as KeyRowsResolver).source.mount),
        ], refuseKeyValueOverlap);
    }

    /**
     * A filter leaf on a served key (`planKeyValueLeaf()`): whether the
     * record the key belongs to has a row of the stored name (the rows the
     * `condition` admits) matching an operand (`eq`, `in`), or carrying a
     * value (`null` checks), with the semantics of the SQL `exists`: a
     * negated form is the exact complement of its positive twin, and a
     * row whose value is null reads as null. A row value is compared in
     * its stored form (`30` as `'30'`). The rows are read when the query
     * runs.
     */
    filter(key: SchemaKey, plan: ConditionPlan, context: MemoryKeyContext) : MemoryKeyFragment {
        const leaf = planKeyValueLeaf(this.source, key, plan);

        return renderKeyValueLeaf<Predicate>(leaf, {
            exists: (operands, negated) => {
                const exists = this.exists(leaf.stored, context, operands ?
                    operands.map((operand) => this.test(operand, context)) :
                    undefined);

                return negated ? (entity) => !exists(entity) : exists;
            },
            and: (left, right) => (entity) => left(entity) && right(entity),
            or: (left, right) => (entity) => left(entity) || right(entity),
        });
    }

    /**
     * The load of a projection, reading the rows of the references that
     * the `condition` admits when the query runs, restricted to the
     * selected names. The mount takes only those exact names and
     * subtracts the excluded ones; a name suffix condition is left to
     * the projection, which hides the keys failing it.
     */
    protected buildLoad(projection: KeyProjection, context: MemoryKeyContext) : KeyRowsLoad {
        const admits = this.admits(context);
        const { keyColumn } = this.source;

        return {
            reference: this.reference,
            projection,
            fetch: (referenceIds) => {
                const ids = new Set(referenceIds.map((id) => normalizeReference(id)));
                const names = projection.names ? new Set(projection.names) : undefined;

                return this.rows.filter((row) => {
                    if (!isObject(row) || !admits(row)) {
                        return false;
                    }

                    const reference = this.referenceOfRow(row);

                    if (reference === null || typeof reference === 'undefined' || !ids.has(normalizeReference(reference))) {
                        return false;
                    }

                    const name = row[keyColumn];

                    return typeof name === 'string' && (!names || names.has(name));
                });
            },
        };
    }

    protected referenceOfRow(row: ObjectLiteral) : unknown {
        return resolveProperty(row, this.foreignKey);
    }

    // -----------------------------------------------------------

    /**
     * Whether a row is visible: the resolver's `condition`, compiled
     * once, case-sensitively.
     */
    protected admits(context: MemoryKeyContext) : Predicate {
        return this.source.condition ? context.compile(this.source.condition) : () => true;
    }

    /**
     * Whether the record has a visible row of the stored name `stored`
     * matching one of `operands`, or without operands, carrying a
     * non-null value. The rows are grouped by parent id when the query
     * runs, once per evaluation (`MemoryKeyContext.memo`), so a row added
     * after the query was compiled counts.
     */
    protected exists(stored: string, context: MemoryKeyContext, operands?: OperandTest[]) : Predicate {
        const admits = this.admits(context);
        const {
            keyColumn, 
            valueColumn, 
            filterColumn, 
        } = this.source;
        const token = {};
        const index = () => context.memo(token, () => {
            const output = new Map<unknown, ObjectLiteral[]>();

            for (const row of this.rows) {
                if (!isObject(row) || row[keyColumn] !== stored || !admits(row)) {
                    continue;
                }

                const parent = this.referenceOfRow(row);

                // a row without a parent matches none, as `fk = id` in SQL.
                if (parent === null || typeof parent === 'undefined') {
                    continue;
                }

                const id = normalizeReference(parent);
                const list = output.get(id);

                if (list) {
                    list.push(row);
                } else {
                    output.set(id, [row]);
                }
            }

            return output;
        });

        // an operand compares the filter column; the null check reads
        // the value column, as a load does.
        const matches = (row: ObjectLiteral) : boolean => {
            // a row whose value is null reads as null, whatever its
            // filter column holds.
            if (normalizeValue(row[valueColumn]) === null) {
                return false;
            }

            if (!operands) {
                return true;
            }

            const value = normalizeValue(row[filterColumn]);

            // `= null` matches nothing in SQL: a null filter column
            // matches no operand, not even one encoded as null.
            if (value === null) {
                return false;
            }

            return operands.some((operand) => isStoredEqual(value, operand) && (!operand.admits || operand.admits(row)));
        };

        return (entity) => {
            // read by its path, as the load reads it: an embedded
            // primary key is a nested property.
            const parent = isObject(entity) ? readKeyPath(entity, this.reference) : undefined;

            if (parent === null || typeof parent === 'undefined') {
                return false;
            }

            return (index().get(normalizeReference(parent)) || []).some(matches);
        };
    }

    /**
     * The test of a planned operand: its stored value, its fold and its
     * own row condition, compiled case-sensitively.
     */
    protected test(operand: KeyValueLeafOperand, context: MemoryKeyContext) : OperandTest {
        return {
            value: operand.value,
            fold: operand.fold,
            ...(operand.condition ? { admits: context.compile(operand.condition) } : {}),
        };
    }
}

/**
 * Serve keys from `(name, value)` rows held in memory: the flat names
 * `keys` (`locale`, a requested name without a row mounts `null`) or
 * every key below the wildcard `prefix` (`attributes` for
 * `'attributes.*'`, mounted as a map), on the records of the schema the
 * resolver is registered under (`defineKeyResolvers()`), wherever a query
 * reaches them. A filter on a served key is an
 * existence check over the rows of the record (`eq`, `ne`, `in`, `nin`
 * and null checks), with the semantics of the SQL adapters; a selected
 * one is mounted onto copies of the returned records.
 */
export function keyRowsResolver<ROW extends ObjectLiteral = ObjectLiteral>(
    options: KeyRowsResolverOptions<ROW>,
) : KeyRowsResolver<ROW> {
    return new KeyRowsResolver(options);
}
