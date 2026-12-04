/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ComparePlan,
    ConditionPlan,
    ElemMatchPlan,
    ICondition,
    KeyValueOperand,
    KeyValueResolved,
    MatchPlan,
    NullCheckPlan,
    OneOfPlan,
} from '@rapiq/core';
import {
    AdapterError,
    ITSELF,
    distributeNegation,
    planCondition,
    toDate,
} from '@rapiq/core';
import type { DrizzleKeyValueRegistry, DrizzleKeyValueSource } from '../key-value';
import type { IMetadata } from '../metadata';
import type { ProviderOptions } from '../provider';
import type { FiltersAdapterOptions, Where } from './types';

/**
 * A folded verdict short-circuits rendering: `in([])` matches
 * nothing, `nin([])` matches everything. Constants never reach the
 * emitted object; an impossible root is reported through the
 * `impossible` flag instead.
 */
type Result = Where | boolean;

type Context = {
    metadata: IMetadata,
    provider: ProviderOptions,

    /**
     * Absolute path prefix of the current quantifier scope, for
     * metadata lookups.
     */
    base: string,

    /**
     * Leaf fields inside a factored scope still carry their original
     * dotted path; this prefix is removed before rendering.
     */
    strip: string,

    /**
     * Inside an elemMatch interior: leaves bind to one element.
     */
    interior?: boolean,

    /**
     * Rendering a key-value row condition: its fields are row columns,
     * never served keys.
     */
    raw?: boolean,
};

type KeyValueLeaf = NullCheckPlan | ComparePlan | OneOfPlan;

type Resolved = KeyValueResolved<DrizzleKeyValueSource>;

type Atom = {
    plan: ConditionPlan,
    key: string,
};

/**
 * Ceiling on the number of conjuncts a mixed tree may expand to while
 * factoring quantifiers. Wire filters are tiny; a tree that exceeds
 * this is adversarial, and failing typed beats a silent semantic
 * downgrade.
 */
const EXPANSION_LIMIT = 64;

/**
 * The operator names of the anchored match modes, for typed refusals.
 */
const MATCH_OPERATORS = {
    starts: 'startsWith',
    ends: 'endsWith',
    contains: 'contains',
} as const;

const LIKE_SPECIAL = /[\\%_]/g;

const LIKE_WILDCARD = /[%_]/;

/**
 * Escape `%`, `_` and the escape character itself so a LIKE operand
 * matches literally. postgres and mysql treat a backslash as the
 * default escape character; the object filter accepts no `ESCAPE`
 * clause, so dialects without that default (sqlite) cannot escape at
 * all and fail typed on wildcard-carrying operands instead.
 */
function escapeLike(text: string) : string {
    return text.replace(LIKE_SPECIAL, (match) => `\\${match}`);
}

// -----------------------------------------------------------

function join(base: string, path: string) : string {
    if (!base) {
        return path;
    }

    return path ? `${base}.${path}` : base;
}

function andCombine(results: Result[]) : Result {
    const parts : Where[] = [];

    for (const result of results) {
        if (result === false) {
            return false;
        }

        if (result !== true) {
            parts.push(result);
        }
    }

    if (parts.length === 0) {
        return true;
    }

    if (parts.length === 1) {
        return parts[0] as Where;
    }

    return { AND: parts };
}

function orCombine(results: Result[]) : Result {
    const parts : Where[] = [];

    for (const result of results) {
        if (result === true) {
            return true;
        }

        if (result !== false) {
            parts.push(result);
        }
    }

    if (parts.length === 0) {
        return false;
    }

    if (parts.length === 1) {
        return parts[0] as Where;
    }

    return { OR: parts };
}

// -----------------------------------------------------------

/**
 * Renders a condition tree into a drizzle relational `where` object,
 * preserving the cross-backend semantics contract:
 *
 * - negation is eliminated up front by the core `distributeNegation`
 *   transform, so this renderer only ever sees leaves in their final
 *   (possibly complemented) form; drizzle's three-valued `NOT` is
 *   never applied to a user condition (the one emitted `NOT` negates
 *   a relation presence test, which is two-valued by construction),
 * - relation traversal quantifies existentially with the quantifier
 *   outermost, exactly like a left join evaluated per row
 *   (`@rapiq/adapter-sql`) or a binding enumeration
 *   (`@rapiq/adapter-memory`),
 * - conditions sharing a to-many path within a conjunction bind to
 *   the SAME element: they are factored into ONE relation-filter
 *   object, drizzle's single existential scope (mixed trees are
 *   expanded to reach that form; `∃` distributes over OR, so
 *   disjunctions need no factoring),
 * - an empty collection contributes exactly one all-null binding
 *   (the left join's null row): every quantifier gains a
 *   `NOT: { relation: true }` absence arm precisely when its interior
 *   holds at that binding, and every to-one hop an absence arm under
 *   the same rule.
 */
export class WhereRenderer {
    protected metadata : IMetadata;

    protected provider : ProviderOptions;

    protected keyValues : DrizzleKeyValueRegistry | undefined;

    /**
     * @param metadata the table metadata.
     * @param provider the dialect capabilities.
     * @param keyValues the key-value sources whose served keys render
     * as relation filters on their rows.
     */
    constructor(metadata: IMetadata, provider: ProviderOptions, keyValues?: DrizzleKeyValueRegistry) {
        this.metadata = metadata;
        this.provider = provider;
        this.keyValues = keyValues;
    }

    // -----------------------------------------------------------

    build(condition: ICondition, options: FiltersAdapterOptions = {}) : {
        where?: Where,
        impossible: boolean,
    } {
        const plan = planCondition(condition, { caseSensitive: options.caseSensitive });

        if (!plan) {
            return { impossible: false };
        }

        const result = this.render(distributeNegation(plan), {
            metadata: this.metadata,
            provider: this.provider,
            base: '',
            strip: '',
        });

        if (result === true) {
            return { impossible: false };
        }

        if (result === false) {
            return { impossible: true };
        }

        return { where: result, impossible: false };
    }

    /**
     * Render a server-authored condition on the rows of the relation at
     * `base` (a key-value source `condition`), case-sensitively.
     */
    buildRowCondition(condition: ICondition, base: string) : Where | boolean {
        const plan = planCondition(condition, { caseSensitive: true });

        if (!plan) {
            return true;
        }

        return this.render(distributeNegation(plan), {
            metadata: this.metadata,
            provider: this.provider,
            base,
            strip: '',
            raw: true,
        });
    }

    // -----------------------------------------------------------

    protected render(plan: ConditionPlan, ctx: Context) : Result {
        switch (plan.kind) {
            case 'constant': {
                return plan.verdict;
            }
            case 'compound': {
                if (plan.negated) {
                    // a residual wrapper only ever encloses kinds
                    // without a complement form; rendering the child
                    // raises the matching typed error. Any other kind
                    // here means the distribution invariant broke:
                    // failing typed beats silently emitting the
                    // positive (inverted) form.
                    const child = plan.children[0] as ConditionPlan;

                    if (child.kind !== 'mod' && child.kind !== 'size') {
                        throw AdapterError.featureUnsupported('filters:negation');
                    }

                    return this.render(child, ctx);
                }

                if (plan.operator === 'or') {
                    // ∃ distributes over OR, so disjuncts never share
                    // a binding and render independently.
                    return orCombine(plan.children.map((child) => this.render(child, ctx)));
                }

                return this.renderAnd(plan.children, ctx);
            }
            case 'elem-match': {
                return this.renderElemMatch(plan, ctx);
            }
            default: {
                return this.renderLeaf(plan, ctx);
            }
        }
    }

    /**
     * A conjunction is where bindings are shared: conditions on one
     * to-many path must land in one relation-filter scope. Children
     * mixing quantifier keys are expanded to disjunctive form first,
     * so each conjunct groups cleanly.
     */
    protected renderAnd(children: ConditionPlan[], ctx: Context) : Result {
        const flattened : ConditionPlan[] = [];

        for (const child of children) {
            if (child.kind === 'compound' && !child.negated && child.operator === 'and') {
                flattened.push(...child.children);
            } else {
                flattened.push(child);
            }
        }

        const pure : Atom[] = [];
        const mixed : ConditionPlan[] = [];

        for (const child of flattened) {
            const keys = this.keysOf(child, ctx);

            if (keys.size <= 1) {
                pure.push({ plan: child, key: keys.values().next().value ?? '' });
            } else {
                mixed.push(child);
            }
        }

        if (mixed.length === 0) {
            return this.renderConjunct(pure, ctx);
        }

        // a mixed child shares a binding with a sibling only through a
        // non-root key that occurs elsewhere too; otherwise it factors
        // internally on its own.
        const shared = mixed.some((child) => {
            const keys = this.keysOf(child, ctx);

            for (const key of keys) {
                if (!key) {
                    continue;
                }

                const elsewhere = pure.some((atom) => atom.key === key) ||
                    mixed.some((other) => other !== child && this.keysOf(other, ctx).has(key));

                if (elsewhere) {
                    return true;
                }
            }

            return false;
        });

        if (!shared) {
            return andCombine([
                this.renderConjunct(pure, ctx),
                ...mixed.map((child) => this.render(child, ctx)),
            ]);
        }

        const conjuncts = this.expand(flattened, ctx);

        return orCombine(conjuncts.map((conjunct) => this.renderConjunct(conjunct, ctx)));
    }

    /**
     * Disjunctive expansion of a conjunction whose children cross
     * quantifier scopes: the standard identity
     * `a ∧ (b ∨ c) = (a ∧ b) ∨ (a ∧ c)`, applied only as far as
     * needed: subtrees confined to a single key stay opaque atoms.
     */
    protected expand(children: ConditionPlan[], ctx: Context) : Atom[][] {
        let conjuncts : Atom[][] = [[]];

        for (const child of children) {
            const branches = this.branchesOf(child, ctx);

            const next : Atom[][] = [];

            for (const conjunct of conjuncts) {
                for (const branch of branches) {
                    next.push([...conjunct, ...branch]);
                }
            }

            if (next.length > EXPANSION_LIMIT) {
                throw AdapterError.featureUnsupported('filters:complexity');
            }

            conjuncts = next;
        }

        return conjuncts;
    }

    protected branchesOf(plan: ConditionPlan, ctx: Context) : Atom[][] {
        const keys = this.keysOf(plan, ctx);

        if (keys.size <= 1) {
            return [[{ plan, key: keys.values().next().value ?? '' }]];
        }

        // only compounds can mix keys
        const compound = plan as Extract<ConditionPlan, { kind: 'compound' }>;

        if (compound.operator === 'or') {
            const output : Atom[][] = [];

            for (const child of compound.children) {
                output.push(...this.branchesOf(child, ctx));
            }

            return output;
        }

        let conjuncts : Atom[][] = [[]];

        for (const child of compound.children) {
            const branches = this.branchesOf(child, ctx);

            const next : Atom[][] = [];

            for (const conjunct of conjuncts) {
                for (const branch of branches) {
                    next.push([...conjunct, ...branch]);
                }
            }

            if (next.length > EXPANSION_LIMIT) {
                throw AdapterError.featureUnsupported('filters:complexity');
            }

            conjuncts = next;
        }

        return conjuncts;
    }

    protected renderConjunct(atoms: Atom[], ctx: Context) : Result {
        const parts : Result[] = [];
        const groups = new Map<string, ConditionPlan[]>();

        for (const atom of atoms) {
            if (!atom.key) {
                parts.push(this.render(atom.plan, ctx));

                continue;
            }

            const group = groups.get(atom.key) ?? [];

            group.push(atom.plan);
            groups.set(atom.key, group);
        }

        groups.forEach((plans, key) => {
            parts.push(this.factor(key, plans, ctx));
        });

        return andCombine(parts);
    }

    /**
     * One relation-filter object for every plan sharing the
     * quantifier path: drizzle evaluates all conditions of the object
     * against the same related record, which is the same-element
     * binding of a left join, where each join row is tested against
     * ALL conditions at once.
     */
    protected factor(path: string, plans: ConditionPlan[], ctx: Context) : Result {
        const segments = path.split('.');
        const name = segments.pop() as string;

        const scoped : Context = {
            ...ctx,
            base: join(ctx.base, path),
            strip: `${ctx.strip}${path}.`,
        };

        const interior = andCombine(plans.map((plan) => this.render(plan, scoped)));
        const matchesNull = plans.every((plan) => this.evalAtNull(plan));

        let node : Result;

        if (interior === false) {
            node = false;
        } else {
            node = { [name]: interior === true ? true : interior };
        }

        if (matchesNull) {
            // the empty collection: its left join contributes exactly
            // one all-null row, and the interior holds there.
            node = orCombine([node, { NOT: { [name]: true } }]);
        }

        return this.wrapToOne(segments, node, matchesNull, ctx);
    }

    /**
     * Wrap leading to-one segments, adding the absence arm when the
     * interior holds at a null binding: an absent relation is the
     * same all-null row a left join produces.
     */
    protected wrapToOne(
        segments: string[],
        node: Result,
        matchesNull: boolean,
        _ctx: Context,
    ) : Result {
        let current = node;

        for (let i = segments.length - 1; i >= 0; i--) {
            const name = segments[i] as string;

            let branch : Result;

            if (current === false) {
                branch = false;
            } else {
                branch = { [name]: current === true ? true : current };
            }

            if (matchesNull) {
                current = orCombine([branch, { NOT: { [name]: true } }]);
            } else {
                current = branch;
            }
        }

        return current;
    }

    // -----------------------------------------------------------

    protected renderElemMatch(plan: ElemMatchPlan, ctx: Context) : Result {
        const relative = this.stripField(plan.field, ctx);
        const absolute = join(ctx.base, relative);

        const segments = relative.split('.');
        const name = segments.pop() as string;

        // walk any to-many prefix through the ordinary factoring path
        const key = this.keyOfPath(relative, ctx);

        if (key && key !== relative) {
            return this.factor(key, [plan], ctx);
        }

        if (this.resolveKeyValue(absolute, ctx)) {
            throw AdapterError.operatorUnsupported('elemMatch', plan.field);
        }

        // a key-value relation is never a list of elements.
        if (this.keyValues && !ctx.raw && !ctx.interior && this.keyValues.isRelation(absolute)) {
            throw AdapterError.featureUnsupported('relations:key-value-join');
        }

        // elemMatch quantifies over the records of a to-many
        // relation; a to-one relation has no elements, and drizzle
        // offers no per-element filter for scalar arrays.
        if (this.metadata.isRelation(absolute) !== true || this.metadata.isToMany(absolute) === false) {
            throw AdapterError.featureUnsupported('filters:elemMatch');
        }

        const scoped : Context = {
            ...ctx,
            base: absolute,
            strip: '',
            interior: true,
        };

        const interior = this.render(plan.condition, scoped);
        const matchesNull = this.evalAtNull(plan);

        let node : Result;

        if (interior === false) {
            node = false;
        } else {
            node = { [name]: interior === true ? true : interior };
        }

        if (matchesNull) {
            node = orCombine([node, { NOT: { [name]: true } }]);
        }

        return this.wrapToOne(segments, node, matchesNull, ctx);
    }

    protected renderLeaf(plan: ConditionPlan, ctx: Context) : Result {
        const leaf = plan as Exclude<ConditionPlan, { kind: 'compound' | 'constant' | 'elem-match' }>;
        const relative = this.stripField(leaf.field, ctx);
        const absolute = join(ctx.base, relative);

        // a path traversing a to-many binds to ONE element, whatever the
        // leaf asks about it: the same-element contract applies to a
        // relation-presence leaf exactly as it does to a column leaf, so
        // the factoring gate comes first. Checking presence before it
        // opened an independent scope, which widens a conjunction and
        // turns the per-binding complement into a collection-wide one.
        const key = this.keyOfPath(relative, ctx);

        if (key) {
            return this.factor(key, [leaf], ctx);
        }

        const resolved = this.resolveKeyValue(absolute, ctx);

        if (resolved) {
            return this.renderKeyValue(leaf, resolved, relative, ctx);
        }

        // a null check on the relation itself addresses the value as
        // a whole, not its elements.
        if (leaf.kind === 'null-check' && this.metadata.isRelation(absolute)) {
            if (this.metadata.isToMany(absolute)) {
                // a collection is always present: possibly empty,
                // never absent, matching @rapiq/adapter-memory.
                return leaf.negated;
            }

            const present = this.presence(relative);

            return leaf.negated ? present : { NOT: present as Where };
        }

        const segments = relative.split('.');
        const name = segments.pop() as string;

        if (name === ITSELF) {
            // the bound element itself is not a column; drizzle has
            // no scalar-array element filter to address it with.
            throw AdapterError.featureUnsupported('filters:itself');
        }

        return this.wrapToOne(
            segments,
            this.renderLiteral(leaf, name, absolute),
            this.evalAtNull(leaf),
            ctx,
        );
    }

    /**
     * "The relation path exists": every hop as a plain presence test
     * (`{ relation: true }`), two-valued by construction and
     * therefore safe under `NOT`.
     */
    protected presence(path: string) : Result {
        const segments = path.split('.');

        let node : Result = true;

        for (let i = segments.length - 1; i >= 0; i--) {
            const name = segments[i] as string;

            node = { [name]: node === true ? true : node };
        }

        return node;
    }

    // -----------------------------------------------------------

    /**
     * The key-value source serving the absolute key `absolute`. A served
     * name of a flat mount inside an elemMatch interior is refused with
     * `featureUnsupported('filters:key-value-elem-match')`: the interior
     * binds every leaf to one element, which an existence check per name
     * cannot express.
     */
    protected resolveKeyValue(absolute: string, ctx: Context) : Resolved | undefined {
        if (!this.keyValues || ctx.raw) {
            return undefined;
        }

        const resolved = this.keyValues.resolve(absolute);

        if (!resolved) {
            return undefined;
        }

        if (ctx.interior) {
            if (typeof resolved.source.mount.relation === 'undefined') {
                throw AdapterError.featureUnsupported('filters:key-value-elem-match');
            }

            return undefined;
        }

        return resolved;
    }

    /**
     * A leaf on a served key: the existence of a row of the source
     * relation of the scope's entity under the stored key, as the SQL
     * `EXISTS`. An existence check is two-valued, so each negated form
     * (`NOT` over the relation filter) is the exact complement of its
     * positive twin; an absent to-one hop takes the absence arm like
     * any leaf.
     */
    protected renderKeyValue(
        plan: ConditionPlan,
        resolved: Resolved,
        relative: string,
        ctx: Context,
    ) : Result {
        const { source } = resolved;

        if (plan.kind === 'match') {
            throw AdapterError.operatorUnsupported(
                plan.pattern.mode === 'regex' ? 'regex' : MATCH_OPERATORS[plan.pattern.mode],
                plan.field,
            );
        }

        if (plan.kind === 'compare' && plan.op !== 'eq') {
            throw AdapterError.operatorUnsupported(plan.op, plan.field);
        }

        if (plan.kind !== 'null-check' && plan.kind !== 'compare' && plan.kind !== 'one-of') {
            throw AdapterError.operatorUnsupported(plan.kind, (plan as { field: string }).field);
        }

        const leaf = plan as KeyValueLeaf;

        // the relation hops before the name; a nested mount serves the
        // root itself.
        const segments = typeof source.mount.relation === 'undefined' ?
            relative.split('.').slice(0, -1) :
            [];
        const base = join(resolved.scope, source.relation);

        const node = (operands?: [KeyValueOperand, boolean][], negated = false) : Result => {
            const interior = this.buildKeyValueRow(resolved, base, operands);

            if (interior === false) {
                return negated;
            }

            const exists = { [source.relation]: interior === true ? true : interior };

            return negated ? { NOT: exists } : exists;
        };

        let result : Result;

        if (leaf.kind === 'null-check') {
            result = node(undefined, !leaf.negated);
        } else if (leaf.kind === 'compare') {
            result = node([this.encodeKeyValue(resolved, leaf, leaf.value)], leaf.negated);
        } else {
            const operands = leaf.values.map((value) => this.encodeKeyValue(resolved, leaf, value));

            if (!leaf.includesNull) {
                result = node(operands, leaf.negated);
            } else if (leaf.negated) {
                result = andCombine([node(operands, true), node()]);
            } else {
                result = orCombine([node(operands), node(undefined, true)]);
            }
        }

        return this.wrapToOne(segments, result, this.evalAtNull(leaf), ctx);
    }

    /**
     * The row filter of a key-value existence check: the source
     * condition, the stored key and one of the operands (each with its
     * own condition) or, without operands, a non-null value.
     */
    protected buildKeyValueRow(
        resolved: Resolved,
        base: string,
        operands?: [KeyValueOperand, boolean][],
    ) : Result {
        const { source } = resolved;
        const valueField = source.valueField || 'value';
        const absolute = join(base, valueField);
        const parts : Result[] = [];

        if (source.condition) {
            parts.push(this.buildRowCondition(source.condition, base));
        }

        parts.push({ [source.keyField || 'name']: { eq: resolved.key } });

        if (operands) {
            parts.push(orCombine(operands.map(([operand, fold]) => andCombine([
                this.foldable(absolute, fold) ?
                    { [valueField]: { ilike: escapeLike(operand.value) } } :
                    { [valueField]: { eq: operand.value } },
                operand.condition ? this.buildRowCondition(operand.condition, base) : true,
            ]))));
        } else if (this.metadata.isNullable(absolute) !== false) {
            parts.push({ [valueField]: { isNotNull: true } });
        }

        return andCombine(parts);
    }

    /**
     * The stored form of an operand and whether it folds: only an
     * original string compares case-insensitively; a custom encode may
     * turn `true` into 'TRUE', which must still match exactly.
     */
    protected encodeKeyValue(
        resolved: Resolved,
        plan: ComparePlan | OneOfPlan,
        value: unknown,
    ) : [KeyValueOperand, boolean] {
        const operand = resolved.source.encode(value, resolved.name);

        if (typeof operand === 'undefined') {
            throw AdapterError.keyValueInvalid(plan.field);
        }

        return [operand, plan.caseFold && typeof value === 'string'];
    }

    // -----------------------------------------------------------

    protected renderLiteral(
        plan: Exclude<ConditionPlan, { kind: 'compound' | 'constant' | 'elem-match' }>,
        name: string,
        absolute: string,
    ) : Result {
        switch (plan.kind) {
            case 'null-check': {
                return this.renderNullCheck(plan, name, absolute);
            }
            case 'compare': {
                return this.renderCompare(plan, name, absolute);
            }
            case 'one-of': {
                return this.renderOneOf(plan, name, absolute);
            }
            case 'match': {
                return this.renderMatch(plan, name, absolute);
            }
            default: {
                // mod, size: no drizzle filter operator exists.
                throw AdapterError.featureUnsupported(`filters:${plan.kind}`);
            }
        }
    }

    protected renderNullCheck(plan: NullCheckPlan, name: string, absolute: string) : Result {
        // a column that cannot hold null decides the check.
        if (this.metadata.isNullable(absolute) === false) {
            return plan.negated;
        }

        return plan.negated ?
            { [name]: { isNotNull: true } } :
            { [name]: { isNull: true } };
    }

    protected renderCompare(plan: ComparePlan, name: string, absolute: string) : Result {
        const value = this.bindValue(absolute, plan.value);

        if (plan.op !== 'eq') {
            // ordering never carries negation after distribution: its
            // complement became the dual operator or a null check. An
            // unnoticed break of that invariant must fail typed, not
            // emit the positive (inverted) form.
            if (plan.negated) {
                throw AdapterError.featureUnsupported('filters:negation');
            }

            return { [name]: { [plan.op]: value } };
        }

        // an insensitive equality lowers to ILIKE with a fully
        // escaped operand: exact comparison, no wildcard semantics
        // (unlike prisma, the operand is built here, so no veto is
        // needed).
        const fold = this.foldable(absolute, plan.caseFold) && typeof value === 'string';

        if (plan.negated) {
            const negative = fold ?
                { [name]: { notIlike: escapeLike(value as string) } } :
                { [name]: { ne: value } };

            return this.orNull(name, negative, absolute);
        }

        return fold ?
            { [name]: { ilike: escapeLike(value as string) } } :
            { [name]: { eq: value } };
    }

    /**
     * The in/nin four-case contract: a null member also matches the
     * absence of a value, and the negated form is the exact
     * complement; drizzle's `in`/`notIn` accept no null member and
     * skip null rows on their own.
     */
    protected renderOneOf(plan: OneOfPlan, name: string, absolute: string) : Result {
        const values = plan.values.map((value) => this.bindValue(absolute, value));

        const fold = this.foldable(absolute, plan.caseFold) &&
            values.some((value) => typeof value === 'string');

        let positive : Where;
        let negative : Where;

        if (fold) {
            // no ILIKE-capable `in` exists: string members become
            // individual (escaped, wildcard-free) ILIKE arms, other
            // members keep the exact membership test.
            const strings : string[] = [];
            const others : unknown[] = [];

            for (const value of values) {
                if (typeof value === 'string') {
                    strings.push(value);
                } else {
                    others.push(value);
                }
            }

            const positives : Where[] = strings.map(
                (value) => ({ [name]: { ilike: escapeLike(value) } }),
            );
            const negatives : Where[] = strings.map(
                (value) => ({ [name]: { notIlike: escapeLike(value) } }),
            );

            if (others.length > 0) {
                positives.push({ [name]: { in: others } });
                negatives.push({ [name]: { notIn: others } });
            }

            positive = orCombine(positives) as Where;
            negative = andCombine(negatives) as Where;
        } else {
            positive = { [name]: { in: values } };
            negative = { [name]: { notIn: values } };
        }

        if (plan.includesNull) {
            if (plan.negated) {
                return this.andNotNull(name, negative, absolute);
            }

            if (this.metadata.isNullable(absolute) === false) {
                // the null member is dead on a required column.
                return positive;
            }

            return { OR: [positive, { [name]: { isNull: true } }] };
        }

        if (plan.negated) {
            return this.orNull(name, negative, absolute);
        }

        return positive;
    }

    protected renderMatch(plan: MatchPlan, name: string, absolute: string) : Result {
        if (plan.pattern.mode === 'regex') {
            // the relational filter object exposes no regular
            // expression operator; the anchored operators map onto
            // LIKE patterns instead.
            throw AdapterError.featureUnsupported('filters:regex');
        }

        const pattern = this.likePattern(plan.pattern.mode, plan.pattern.text);
        const fold = this.foldable(absolute, plan.ignoreCase);

        if (plan.negated) {
            const operator = fold ? 'notIlike' : 'notLike';

            return this.orNull(name, { [name]: { [operator]: pattern } }, absolute);
        }

        const operator = fold ? 'ilike' : 'like';

        return { [name]: { [operator]: pattern } };
    }

    // -----------------------------------------------------------

    /**
     * Whether the plan holds at the all-null binding an empty
     * collection (or absent to-one relation) contributes; decides the
     * absence arms. Deliberately independent of column nullability: a
     * left join produces null for non-nullable columns too.
     */
    protected evalAtNull(plan: ConditionPlan) : boolean {
        switch (plan.kind) {
            case 'constant': {
                return plan.verdict;
            }
            case 'compound': {
                if (plan.negated) {
                    return false;
                }

                if (plan.operator === 'or') {
                    return plan.children.some((child) => this.evalAtNull(child));
                }

                return plan.children.every((child) => this.evalAtNull(child));
            }
            case 'null-check': {
                return !plan.negated;
            }
            case 'compare': {
                return plan.op === 'eq' && plan.negated;
            }
            case 'one-of': {
                return plan.negated ? !plan.includesNull : plan.includesNull;
            }
            case 'match': {
                return plan.negated;
            }
            case 'elem-match': {
                // a null collection contributes one null binding of
                // its own, matching @rapiq/adapter-memory.
                return this.evalAtNull(plan.condition);
            }
            default: {
                return false;
            }
        }
    }

    /**
     * Quantifier key of a leaf path, the prefix up to and including
     * the first to-many segment, or the empty string for paths that
     * traverse none. Leaves sharing a key share a binding.
     */
    protected keyOfPath(relative: string, ctx: Context) : string {
        const segments = relative.split('.');

        // the final segment is the addressed value, not a hop:
        // except when the leaf addresses through it (dotted).
        for (let i = 0; i < segments.length - 1; i++) {
            const prefix = segments.slice(0, i + 1).join('.');

            if (this.metadata.isToMany(join(ctx.base, prefix))) {
                return prefix;
            }
        }

        return '';
    }

    protected keysOf(plan: ConditionPlan, ctx: Context) : Set<string> {
        switch (plan.kind) {
            case 'compound': {
                const output = new Set<string>();

                for (const child of plan.children) {
                    this.keysOf(child, ctx).forEach((key) => output.add(key));
                }

                return output;
            }
            case 'constant': {
                return new Set();
            }
            case 'elem-match': {
                // an elemMatch opens its own quantifier scope and
                // never shares a binding, so it behaves like a root
                // atom unless its own path traverses a to-many first.
                const key = this.keyOfPath(this.stripField(plan.field, ctx), ctx);

                return new Set([key && key !== this.stripField(plan.field, ctx) ? key : '']);
            }
            default: {
                const leaf = plan as Extract<ConditionPlan, { field: string }>;

                // a relation-presence leaf reports the binding its path
                // traverses, like every other leaf: keyOfPath answers ''
                // when nothing to-many is crossed, so a root-level
                // presence still factors into no scope.
                return new Set([this.keyOfPath(this.stripField(leaf.field, ctx), ctx)]);
            }
        }
    }

    protected stripField(field: string, ctx: Context) : string {
        if (ctx.strip && field.startsWith(ctx.strip)) {
            return field.slice(ctx.strip.length);
        }

        return field;
    }

    // -----------------------------------------------------------

    /**
     * The case-fold policy verdict from the core lowering, narrowed
     * by the capability vetoes: the dialect must render `ILIKE` and
     * the column must hold strings.
     */
    protected foldable(absolute: string, caseFold: boolean) : boolean {
        if (!caseFold || !this.provider.caseInsensitiveLike) {
            return false;
        }

        return this.metadata.isString(absolute) !== false;
    }

    /**
     * Read an equality or ordering operand on a date column back as
     * the instant it denotes. The wire is untyped, so a date reaches
     * the adapter as an ISO string, which drizzle hands straight to
     * the column's `mapToDriverValue` and fails on
     * ("value.getTime is not a function"); a value denoting no instant
     * is refused here rather than answered with a server error.
     *
     * Patterns and modulo operands never pass through: they are not
     * values of the column's own domain.
     */
    protected bindValue(absolute: string, value: unknown) : unknown {
        if (
            value === null ||
            typeof value === 'undefined' ||
            !this.metadata.isDate?.(absolute)
        ) {
            return value;
        }

        const date = toDate(value);

        if (!date) {
            throw AdapterError.keyValueInvalid(absolute);
        }

        return date;
    }

    /**
     * The anchored-operator wildcard pattern. Dialects without a
     * default LIKE escape character (sqlite) cannot match a literal
     * `%`/`_`: typed failure instead of a silently widened match.
     */
    protected likePattern(mode: 'starts' | 'ends' | 'contains', text: string) : string {
        let body : string;

        if (this.provider.likeEscape) {
            body = escapeLike(text);
        } else {
            if (LIKE_WILDCARD.test(text)) {
                throw AdapterError.featureUnsupported('filters:like-wildcard');
            }

            body = text;
        }

        switch (mode) {
            case 'starts': {
                return `${body}%`;
            }
            case 'ends': {
                return `%${body}`;
            }
            default: {
                return `%${body}%`;
            }
        }
    }

    /**
     * The null arm that makes a negated leaf the exact complement of
     * its positive twin, dropped when the column provably never holds
     * null.
     */
    protected orNull(name: string, where: Where, absolute: string) : Where {
        if (this.metadata.isNullable(absolute) === false) {
            return where;
        }

        return { OR: [where, { [name]: { isNull: true } }] };
    }

    protected andNotNull(name: string, where: Where, absolute: string) : Where {
        if (this.metadata.isNullable(absolute) === false) {
            return where;
        }

        return { AND: [where, { [name]: { isNotNull: true } }] };
    }
}
