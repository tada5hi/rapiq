/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyResolverRegistry } from '@rapiq/adapter-kit';
import { filterKey, isPlanNegated, placeKeyCondition } from '@rapiq/adapter-kit';
import type {
    ComparePlan,
    CompoundPlan,
    ConstantPlan,
    ElemMatchPlan,
    IPlanInterpreter,
    MatchPlan,
    ModPlan,
    NullCheckPlan,
    OneOfPlan,
    SizePlan,
} from '@rapiq/core';
import {
    AdapterError,
    FILTER_OPERATOR_SEMANTICS,
    ITSELF,
    interpretPlan,
    isCondition,
    planCondition,
} from '@rapiq/core';
import {
    compareValues,
    isValueEqual,
    normalizeValue,
    resolveProperty,
    toText,
} from '../../helpers';
import type { MemoryKeyContext, MemoryKeyResolver } from '../../keys';
import { BINDING_ELEMENT_FLAG, BINDING_SCOPE_SEPARATOR } from './constants';
import type { ConditionEval, ValueTest } from './types';

/**
 * Positive leaf tests treat an array value by element
 * (membership semantics where SQL has no array columns).
 */
function anyValue(test: ValueTest) : ValueTest {
    return (value) => {
        if (Array.isArray(value)) {
            return value.some((element) => test(normalizeValue(element)));
        }

        return test(value);
    };
}

/**
 * Compiles a condition plan into per-binding evaluation functions and
 * collects the relation paths the tree references. Operator semantics
 * (complement law, IN decomposition, case-fold policy, pattern
 * derivation, value validation) are decided by the core lowering —
 * this interpreter only compiles primitives into value tests. Field
 * prefixes compose through elemMatch exactly like the SQL adapter, so
 * conditions sharing a relation path bind to the same array element.
 */
export class FiltersCompiler implements IPlanInterpreter<ConditionEval> {
    public readonly paths : Set<string>;

    public readonly itself = true;

    protected bindingPrefix : string;

    protected scopeSequence : number;

    /**
     * The plain field prefix of the enclosing elemMatch interiors
     * (`items.`), without scope discriminators.
     */
    protected fieldPrefix : string;

    protected keyResolverRegistry : KeyResolverRegistry<MemoryKeyContext, MemoryKeyResolver> | undefined;

    /**
     * How the condition a key resolver answers for a leaf compares
     * strings: as the filter it stands in.
     */
    protected caseSensitive : string[] | boolean | undefined;

    /**
     * @param keyResolverRegistry the key resolvers: a leaf on a key one of them claims
     * is that resolver's to evaluate.
     * @param caseSensitive the case policy of the filter (`planCondition`).
     */
    constructor(
        keyResolverRegistry?: KeyResolverRegistry<MemoryKeyContext, MemoryKeyResolver>,
        caseSensitive?: string[] | boolean,
    ) {
        this.paths = new Set();
        this.bindingPrefix = '';
        this.fieldPrefix = '';
        this.scopeSequence = 0;
        this.keyResolverRegistry = keyResolverRegistry;
        this.caseSensitive = caseSensitive;
    }

    // -----------------------------------------------------------

    compound(plan: CompoundPlan) : ConditionEval {
        const children = plan.children.map(
            (child) => interpretPlan(child, this),
        );

        let combined : ConditionEval;

        if (plan.operator === 'or') {
            combined = (ctx, root) => children.some((child) => child(ctx, root));
        } else {
            combined = (ctx, root) => children.every((child) => child(ctx, root));
        }

        if (plan.negated) {
            return (ctx, root) => !combined(ctx, root);
        }

        return combined;
    }

    constant(plan: ConstantPlan) : ConditionEval {
        return () => plan.verdict;
    }

    nullCheck(plan: NullCheckPlan) : ConditionEval {
        const claimed = this.keyLeaf(plan);

        if (claimed) {
            return claimed;
        }

        const base : ValueTest = (value) => normalizeValue(value) === null;
        const test = plan.elementwise ? anyValue(base) : base;

        return this.leaf(plan.field, this.negate(test, plan.negated));
    }

    compare(plan: ComparePlan) : ConditionEval {
        const claimed = this.keyLeaf(plan);

        if (claimed) {
            return claimed;
        }

        if (plan.op === 'eq') {
            const test = anyValue(this.buildValueEqualTest(plan.value, plan.caseFold));

            return this.leaf(plan.field, this.negate(test, plan.negated));
        }

        const range = FILTER_OPERATOR_SEMANTICS[plan.op].compare;

        return this.leaf(plan.field, this.buildCompareTest(plan.value, range.min, range.max));
    }

    oneOf(plan: OneOfPlan) : ConditionEval {
        const claimed = this.keyLeaf(plan);

        if (claimed) {
            return claimed;
        }

        const tests = plan.values.map(
            (value) => this.buildValueEqualTest(value, plan.caseFold),
        );

        if (plan.includesNull) {
            tests.push((value) => isValueEqual(value, null));
        }

        const test = anyValue(
            (value) => tests.some((item) => item(value)),
        );

        return this.leaf(plan.field, this.negate(test, plan.negated));
    }

    match(plan: MatchPlan) : ConditionEval {
        const claimed = this.keyLeaf(plan);

        if (claimed) {
            return claimed;
        }

        let regex : RegExp;

        if (plan.pattern.mode === 'regex') {
            try {
                regex = new RegExp(plan.pattern.source, plan.pattern.flags);
            } catch {
                throw AdapterError.featureUnsupported('filters:regex:value');
            }
        } else {
            regex = new RegExp(plan.regexSource, plan.ignoreCase ? 'i' : '');
        }

        const test = anyValue((value) => {
            const text = toText(value);

            if (text === undefined) {
                return false;
            }

            return regex.test(text);
        });

        return this.leaf(plan.field, this.negate(test, plan.negated));
    }

    mod(plan: ModPlan) : ConditionEval {
        const claimed = this.keyLeaf(plan);

        if (claimed) {
            return claimed;
        }

        return this.leaf(plan.field, anyValue(
            (value) => typeof value === 'number' &&
                Number.isFinite(value) &&
                value % plan.divisor === plan.remainder,
        ));
    }

    size(plan: SizePlan) : ConditionEval {
        const claimed = this.keyLeaf(plan);

        if (claimed) {
            return claimed;
        }

        if (plan.count === null) {
            return this.leaf(plan.field, () => false);
        }

        const { count } = plan;

        // the condition addresses the array itself, not its elements —
        // missing or non-array values never match (mongo parity).
        return this.leaf(plan.field, (value) => Array.isArray(value) &&
            value.length === count);
    }

    elemMatch(plan: ElemMatchPlan) : ConditionEval {
        const claimed = this.keyLeaf(plan);

        if (claimed) {
            return claimed;
        }

        const oldBindingPrefix = this.bindingPrefix;
        const oldFieldPrefix = this.fieldPrefix;

        // every elemMatch opens its own quantifier scope: the
        // discriminated segment gives this interior an element binding
        // of its own, so two elemMatches on one field quantify
        // independently (e.g. one per $all value).
        this.scopeSequence += 1;
        this.bindingPrefix = `${oldBindingPrefix}${plan.field}${BINDING_SCOPE_SEPARATOR}${this.scopeSequence}.`;
        this.fieldPrefix = `${oldFieldPrefix}${plan.field}.`;

        try {
            return interpretPlan(plan.condition, this);
        } finally {
            this.bindingPrefix = oldBindingPrefix;
            this.fieldPrefix = oldFieldPrefix;
        }
    }

    // -----------------------------------------------------------

    /**
     * Hand a leaf on a key a resolver claims to that resolver: its
     * fragment, a predicate over the record the key belongs to (the root
     * record, or the element bound to the relation path), is the
     * condition (`IKeyResolver.filter`); a condition it answers is placed
     * at the key's relation path (`placeKeyCondition()`) and compiled
     * like the filter around it. Undefined for a property path.
     * A claimed key inside an `elemMatch` interior is refused
     * (`featureUnsupported('filters:key-resolver-elem-match')`, traced at
     * the key): the interior binds every leaf to one element, which a
     * fragment per leaf cannot express.
     */
    protected keyLeaf(
        plan: NullCheckPlan | ComparePlan | OneOfPlan | MatchPlan | ModPlan | SizePlan | ElemMatchPlan,
    ) : ConditionEval | undefined {
        if (!this.keyResolverRegistry || plan.field === ITSELF) {
            return undefined;
        }

        const name = this.fieldPrefix + plan.field;
        const resolved = this.keyResolverRegistry.resolve(name);

        if (!resolved.key) {
            return undefined;
        }

        if (this.fieldPrefix) {
            throw AdapterError.keyResolverElemMatchUnsupported(name);
        }

        const { path } = resolved;
        const registry = this.keyResolverRegistry;
        const fragment = filterKey(resolved.resolver, resolved.key, plan, registry.context(path), path);

        if (isCondition(fragment)) {
            const condition = placeKeyCondition(fragment, {
                path,
                name: resolved.name,
                negated: isPlanNegated(plan),
                isClaimed: (field) => typeof registry.resolve(field).resolver !== 'undefined',
            });
            const lowered = planCondition(condition, { caseSensitive: this.caseSensitive });

            return lowered ? interpretPlan(lowered, this) : () => true;
        }

        if (path.length === 0) {
            return (_ctx, root) => fragment(root);
        }

        this.registerPath(path);

        return (ctx) => fragment(ctx.get(path));
    }

    // -----------------------------------------------------------

    protected leaf(field: string, test: ValueTest) : ConditionEval {
        if (field === ITSELF) {
            // the marker addresses the element bound by the enclosing
            // elemMatch scope; outside one it has no referent.
            if (!this.bindingPrefix) {
                throw AdapterError.featureUnsupported('filters:itself');
            }

            const path = this.bindingPrefix.slice(0, -1);
            const flag = `${path}${BINDING_ELEMENT_FLAG}`;

            this.registerPath(path);

            return (ctx) => ctx.get(flag) === true &&
                test(normalizeValue(ctx.get(path)));
        }

        const key = `${this.bindingPrefix}${field}`;
        const separatorIndex = key.lastIndexOf('.');

        if (separatorIndex === -1) {
            return (_ctx, root) => test(resolveProperty(root, key));
        }

        const path = key.slice(0, separatorIndex);
        const name = key.slice(separatorIndex + 1);

        this.registerPath(path);

        return (ctx) => test(resolveProperty(ctx.get(path), name));
    }

    protected registerPath(path: string) : void {
        const segments = path.split('.');

        for (let i = 0; i < segments.length; i++) {
            this.paths.add(segments.slice(0, i + 1).join('.'));
        }
    }

    // -----------------------------------------------------------

    /**
     * Complement law: the negation wraps OUTSIDE element
     * quantification, so a negated leaf is the exact complement of
     * its positive twin — null/missing values match.
     */
    protected negate(test: ValueTest, negated: boolean) : ValueTest {
        if (negated) {
            return (value) => !test(value);
        }

        return test;
    }

    /**
     * Single-value equality: `caseFold` carries the settled policy
     * verdict (string condition, field not opted out) — string
     * comparisons then fold on both sides, mirroring the SQL
     * adapter's lower()-wrapped rendering.
     *
     * Folding only ever governs a string *value*: anything else falls
     * through to plain value equality, which is where a date value
     * reads a string operand as the instant it denotes. The SQL side
     * reaches the same place through `isCaseFoldable`, which exempts
     * non-string columns from the fold.
     */
    protected buildValueEqualTest(input: unknown, caseFold: boolean) : ValueTest {
        const condition = normalizeValue(input);

        if (
            caseFold &&
            typeof condition === 'string'
        ) {
            const lowered = condition.toLowerCase();

            return (value) => (
                typeof value === 'string' ?
                    value.toLowerCase() === lowered :
                    isValueEqual(value, condition)
            );
        }

        return (value) => isValueEqual(value, condition);
    }

    protected buildCompareTest(input: unknown, min: number, max: number) : ValueTest {
        const condition = normalizeValue(input);

        return anyValue((value) => {
            const result = compareValues(value, condition);

            if (result === undefined) {
                return false;
            }

            return result >= min && result <= max;
        });
    }
}
