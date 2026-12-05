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
    ObjectLiteral,
    ScopedKey,
} from '@rapiq/core';
import { AdapterError, isObject } from '@rapiq/core';
import type { KeyValueLeafOperand, KeyValueSource } from '../key-value';
import {
    assertKeyValueOverlap,
    defineKeyValueSource,
    planKeyValueLeaf,
    renderKeyValueLeaf,
    selectKeyValueReads,
} from '../key-value';
import { mountKeyValueRows } from '../key-value/apply';
import { isKeyValueMountName } from '../key-value/mount/module';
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
 * an owner, for a backend nesting relations in the records it returns
 * (prisma, drizzle): a filter leaf on a served key is a relation filter
 * over the rows, a load selects the relation under the records of a
 * scope, and the mount reads the rows off each record. A backend adds the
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

    readonly owner: string;

    readonly relation: string;

    protected constructor(options: KeyRelationSourceOptions<ROW>) {
        const {
            owner,
            relation,
            keyField,
            valueField,
            ...rest
        } = options;

        this.source = defineKeyValueSource<ROW>({
            ...rest,
            ...(keyField ? { keyColumn: keyField } : {}),
            ...(valueField ? { valueColumn: valueField } : {}),
        });
        this.owner = owner;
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

    /**
     * Whether the rows hang off the records `scope` reaches: those of
     * the owner.
     */
    serves(scope: string, context: CONTEXT) : boolean {
        return context.ownerOf(scope) === this.owner;
    }

    has(key: ScopedKey, context: CONTEXT) : boolean {
        return isKeyValueMountName(this.source.mount, key.name) &&
            this.serves(key.scope, context);
    }

    /**
     * Refuse, when the adapter is constructed, a resolver another one of
     * the owner shares its relation with
     * (`featureUnsupported('key-value:relation-shared')`: a level selects
     * a relation once) or serves one of its names with
     * (`key-value:overlap`), and a name, or a prefix, its owner has a
     * field of (`key-value:overlap`).
     */
    validate(resolvers: readonly IKeyResolver<CONTEXT, any, any, any>[], context: CONTEXT) : void {
        for (const other of resolvers) {
            if (other === this || !isKeyRelationResolver(other)) {
                continue;
            }

            if (other.owner === this.owner && other.relation === this.relation) {
                throw AdapterError.featureUnsupported('key-value:relation-shared');
            }

            assertKeyValueOverlap([
                { mount: this.source.mount, owners: [this.owner] },
                { mount: other.source.mount, owners: [other.owner] },
            ]);
        }

        const { mount } = this.source;
        const names = typeof mount.prefix === 'undefined' ? mount.names : [mount.prefix];

        for (const name of names) {
            if (context.hasField(this.owner, name)) {
                throw AdapterError.featureUnsupported('key-value:overlap');
            }
        }
    }

    // -----------------------------------------------------------

    /**
     * A filter leaf on a served key (`planKeyValueLeaf()`): whether the
     * record has a row of the relation under the stored name matching an
     * operand (`eq`, `in`) or carrying a value (`null` checks), as a
     * relation filter. An existence check is two-valued, so each negated
     * form is the exact complement of its positive twin.
     */
    filter(key: ScopedKey, plan: ConditionPlan, context: CONTEXT) : WHERE | boolean {
        const leaf = planKeyValueLeaf(this.source, key, plan);
        const base = join(key.scope, this.relation);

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
     * One load per selection (`selectKeyValueReads()`): the relation at
     * the selection's scope, restricted to the rows the `condition`
     * admits and, for a read of named keys, to those names. A whole-prefix
     * read is never narrowed by its exclusions or its name suffix
     * condition: the mount subtracts the excluded names, the consumer's
     * post-fetch pass hides the keys the condition fails.
     */
    planLoads(request: KeyLoadRequest, context: CONTEXT) : KeyValueRelationLoad[] {
        const { keyColumn, condition } = this.source;

        return selectKeyValueReads(this.source.mount, request, (scope) => this.serves(scope, context))
            .map((selection) => {
                const parts : (WHERE | boolean)[] = [];

                if (condition) {
                    parts.push(context.renderCondition(condition, join(selection.scope, this.relation)));
                }

                if (selection.names) {
                    parts.push({ [keyColumn]: { in: selection.names } } as unknown as WHERE);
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

                return {
                    scope: selection.scope,
                    relation: this.relation,
                    args,
                    selection,
                };
            });
    }

    /**
     * Mount the rows of a load, read off each record's relation, by its
     * selection: a flat name without a row as `null`, a prefix as a map;
     * only the exact names a named read requests, without the excluded.
     * A whole-prefix read mounts every loaded key: hiding the keys its
     * name suffix condition fails is the consumer's post-fetch pass.
     */
    mount(entities: ObjectLiteral[], loaded: KeyRelationLoaded<KeyValueRelationLoad>) : void {
        const owners = new Map<ObjectLiteral, ObjectLiteral>();
        const rows : ObjectLiteral[] = [];

        for (const entity of entities) {
            const value = entity[this.relation];

            if (!Array.isArray(value)) {
                continue;
            }

            for (const row of value) {
                if (isObject(row)) {
                    owners.set(row, entity);
                    rows.push(row);
                }
            }
        }

        const { keyColumn } = this.source;

        mountKeyValueRows(entities, loaded.load.selection, rows, this.source.mount, {
            parentOf: (record) => record,
            parentOfRow: (row) => owners.get(row),
            nameOfRow: (row) => row[keyColumn],
            decode: (row) => this.source.decode(row as ROW),
        });
    }

    // -----------------------------------------------------------

    /**
     * The row filter of an existence check: the `condition`, the stored
     * name and one of the operands (each with its own condition) or,
     * without operands, a non-null value.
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
            condition,
        } = this.source;
        const path = join(base, valueColumn);
        const parts : (WHERE | boolean)[] = [];

        if (condition) {
            parts.push(context.renderCondition(condition, base));
        }

        parts.push(this.renderKeyEquals(keyColumn, stored));

        if (operands) {
            parts.push(orWhere(operands.map((operand) => andWhere([
                this.renderValueEquals(valueColumn, path, context.bindValue(path, operand.value), operand.fold, context),
                operand.condition ? context.renderCondition(operand.condition, base) : true,
            ]))));
        } else if (context.isNullable(path) !== false) {
            parts.push(this.renderValuePresent(valueColumn));
        }

        return andWhere(parts);
    }
}
