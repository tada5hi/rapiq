/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ConditionPlan,
    IKeyResolver,
    KeyLoadRequest,
    KeyMount,
    ObjectLiteral,
    SchemaKey,
} from '@rapiq/core';
import {
    AdapterError,
    assertKeyMountOverlap,
    isKeyMountName,
    isObject,
    projectKeyRead,
} from '@rapiq/core';
import type { KeyValueLeafOperand, KeyValueSource } from '../key-value';
import {
    defineKeyValueSource,
    planKeyValueLeaf,
    refuseKeyValueOverlap,
    renderKeyValueLeaf,
} from '../key-value';
import { mountKeyValueRows } from '../key-value/apply';
import type {
    KeyRelationContext,
    KeyRelationLoaded,
    KeyRelationSourceOptions,
    KeyValueRelationLoad,
} from './types';

/**
 * The brand of a key-value resolver over a relation of rows, shared by
 * every copy of the package.
 */
const KEY_RELATION_RESOLVER = Symbol.for('@rapiq/adapter-kit/key-relation-resolver');

/**
 * Whether `input` is a key-value resolver over a relation of rows
 * (`BaseKeyRelationResolver`), of this or another copy of the package.
 */
export function isKeyRelationResolver(input: unknown) : input is BaseKeyRelationResolver<any, any> {
    return isObject(input) && (input as Record<symbol, unknown>)[KEY_RELATION_RESOLVER] === true;
}

function join(base: string, path: string) : string {
    return base ? `${base}.${path}` : path;
}

/**
 * Conjoin parts of a `where`, `true` holding always and `false` never.
 *
 * @internal
 */
export function andWhere<WHERE extends ObjectLiteral>(parts: (WHERE | boolean)[]) : WHERE | boolean {
    if (parts.includes(false)) {
        return false;
    }

    const output = parts.filter((part) : part is WHERE => part !== true);

    if (output.length === 0) {
        return true;
    }

    return output.length === 1 ? output[0] as WHERE : { AND: output } as unknown as WHERE;
}

/**
 * Disjoin parts of a `where`, `true` holding always and `false` never.
 *
 * @internal
 */
export function orWhere<WHERE extends ObjectLiteral>(parts: (WHERE | boolean)[]) : WHERE | boolean {
    if (parts.includes(true)) {
        return true;
    }

    const output = parts.filter((part) : part is WHERE => part !== false);

    if (output.length === 0) {
        return false;
    }

    return output.length === 1 ? output[0] as WHERE : { OR: output } as unknown as WHERE;
}

/**
 * A key resolver over the `(name, value)` rows of a to-many relation of
 * the records of the schema it is registered under, for a backend
 * nesting relations in the records it returns (prisma, drizzle): a
 * filter leaf on a served key is a relation filter over the rows, a load
 * selects the relation under the records at a relation path, and the
 * mount reads the rows off each record. A backend adds the
 * shape of a relation filter, of an equality on the stored name and on
 * the value, and of a non-null check; its `where` combines with
 * `{ AND }` and `{ OR }`.
 */
export abstract class BaseKeyRelationResolver<
    CONTEXT extends KeyRelationContext<WHERE>,
    WHERE extends ObjectLiteral = ObjectLiteral,
    ROW extends ObjectLiteral = ObjectLiteral,
> implements IKeyResolver<CONTEXT, WHERE | boolean, KeyValueRelationLoad[], KeyRelationLoaded<KeyValueRelationLoad>> {
    readonly [KEY_RELATION_RESOLVER] = true;

    readonly source: KeyValueSource<ROW>;

    /**
     * The names the source serves (`IKeyResolver.keyMount`).
     */
    get keyMount() : KeyMount {
        return this.source.mount;
    }

    readonly relation: string;

    protected constructor(options: KeyRelationSourceOptions<ROW>) {
        const {
            relation,
            keyField,
            valueField,
            filterField,
            ...rest
        } = options;

        this.source = defineKeyValueSource<ROW>({
            ...rest,
            ...(keyField ? { keyColumn: keyField } : {}),
            ...(valueField ? { valueColumn: valueField } : {}),
            ...(filterField ? { filterColumn: filterField } : {}),
        });
        this.relation = relation;
    }

    // -----------------------------------------------------------

    /**
     * The relation filter over the rows of the resolver's relation:
     * whether a record has a row matching `interior` (`true`: any row),
     * or with `negated` none.
     */
    protected abstract renderExists(interior: WHERE | true, negated: boolean): WHERE;

    /**
     * The equality of the row field `field` with the stored name
     * `stored`, compared exactly.
     */
    protected abstract renderKeyEquals(field: string, stored: string): WHERE;

    /**
     * The equality of the row field `field` (at `path` from the root)
     * with an operand's stored `value` (bound by the context's
     * `bindValue`), case-folded by `fold` where the backend can.
     */
    protected abstract renderValueEquals(field: string, path: string, value: unknown, fold: boolean, context: CONTEXT): WHERE;

    /**
     * The check that the row field `field` holds a value (not null).
     */
    protected abstract renderValuePresent(field: string): WHERE;

    // -----------------------------------------------------------

    has(key: SchemaKey) : boolean {
        return isKeyMountName(this.source.mount, key.name);
    }

    /**
     * Refuse, when the adapter is constructed, a resolver another one of
     * its schema shares its relation with
     * (`featureUnsupported('key-value:relation-shared')`: a level selects
     * a relation once) or serves one of its names with
     * (`key-value:overlap`). A name the records store themselves is
     * refused when a key is read (`KeyResolverRegistry.resolve()`).
     */
    validate(resolvers: readonly IKeyResolver<CONTEXT, any, any, any>[]) : void {
        const mounts = [this.source.mount];

        for (const other of resolvers) {
            if (other === this || !isKeyRelationResolver(other)) {
                continue;
            }

            if (other.relation === this.relation) {
                throw AdapterError.featureUnsupported('key-value:relation-shared');
            }

            mounts.push(other.source.mount);
        }

        assertKeyMountOverlap(mounts, refuseKeyValueOverlap);
    }

    // -----------------------------------------------------------

    /**
     * A filter leaf on a served key (`planKeyValueLeaf()`): whether the
     * record has a row of the relation under the stored name matching an
     * operand (`eq`, `in`) or carrying a value (`null` checks), as a
     * relation filter. An existence check is two-valued, so each negated
     * form is the exact complement of its positive twin.
     */
    filter(key: SchemaKey, plan: ConditionPlan, context: CONTEXT) : WHERE | boolean {
        const leaf = planKeyValueLeaf(this.source, key, plan);
        const base = join(context.path, this.relation);

        return renderKeyValueLeaf<WHERE | boolean>(leaf, {
            exists: (operands, negated) => {
                const interior = this.buildRow(leaf.stored, base, context, operands);

                if (interior === false) {
                    return negated;
                }

                return this.renderExists(interior, negated);
            },
            and: (left, right) => andWhere([left, right]),
            or: (left, right) => orWhere([left, right]),
        });
    }

    /**
     * The load of the projection of the records at the context's path
     * (`projectKeyRead()`): the relation under them, restricted to
     * the rows the `condition` admits and, for a read of named keys, to
     * those names. A whole-prefix read is never narrowed by its
     * exclusions or its name suffix condition: the mount subtracts the
     * excluded names, the consumer's post-fetch pass hides the keys the
     * condition fails.
     */
    planLoads(request: KeyLoadRequest, context: CONTEXT) : KeyValueRelationLoad[] {
        const { keyColumn, condition } = this.source;
        const projection = projectKeyRead(this.source.mount, request);

        if (!projection) {
            return [];
        }

        const parts : (WHERE | boolean)[] = [];

        if (condition) {
            parts.push(context.renderCondition(condition, join(context.path, this.relation)));
        }

        if (projection.names) {
            parts.push({ [keyColumn]: { in: projection.names } } as unknown as WHERE);
        }

        const where = andWhere(parts);
        let args : ObjectLiteral | true = true;

        if (where === false) {
            // a nested empty `OR` is stripped by the backends,
            // not false: an empty `in` matches nothing instead.
            args = { where: { [keyColumn]: { in: [] } } };
        } else if (where !== true) {
            args = { where };
        }

        return [{
            relation: this.relation,
            args,
            projection,
        }];
    }

    /**
     * Mount the rows of a load, read off each record's relation (the
     * rows `hydrate` hands over with the record each was read off), by
     * its projection: a flat name without a row as `null`, a prefix as a map;
     * only the exact names a named read requests, without the excluded.
     * A whole-prefix read mounts every loaded key: hiding the keys its
     * name suffix condition fails is the consumer's post-fetch pass.
     */
    mount(entities: ObjectLiteral[], loaded: KeyRelationLoaded<KeyValueRelationLoad>) : void {
        const { keyColumn } = this.source;

        mountKeyValueRows(entities, loaded.load.projection, loaded.rows, this.source.mount, {
            referenceOf: (record) => record,
            referenceOfRow: (row) => loaded.recordOf(row),
            nameOfRow: (row) => row[keyColumn],
            decode: (row) => this.source.decode(row as ROW),
        });
    }

    // -----------------------------------------------------------

    /**
     * The row filter of an existence check: the `condition`, the stored
     * name and one of the operands (each with its own condition), compared
     * with the filter field, or without operands a non-null value field.
     *
     * @internal
     */
    protected buildRow(
        stored: string,
        base: string,
        context: CONTEXT,
        operands?: KeyValueLeafOperand[],
    ) : WHERE | boolean {
        const {
            keyColumn,
            valueColumn,
            filterColumn,
            condition,
        } = this.source;
        const path = join(base, valueColumn);
        const filterPath = join(base, filterColumn);
        const parts : (WHERE | boolean)[] = [];

        if (condition) {
            parts.push(context.renderCondition(condition, base));
        }

        parts.push(this.renderKeyEquals(keyColumn, stored));

        if (operands) {
            parts.push(orWhere(operands.map((operand) => andWhere([
                this.renderValueEquals(filterColumn, filterPath, context.bindValue(filterPath, operand.value), operand.fold, context),
                operand.condition ? context.renderCondition(operand.condition, base) : true,
            ]))));
        }

        // a row whose value is null reads as null: no operand matches it,
        // whatever a separate filter field holds.
        const present = !operands || filterColumn !== valueColumn;

        if (present && context.isNullable(path) !== false) {
            parts.push(this.renderValuePresent(valueColumn));
        }

        return andWhere(parts);
    }
}
