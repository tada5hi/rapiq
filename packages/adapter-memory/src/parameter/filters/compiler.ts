/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ComparePlan,
    CompoundPlan,
    ConstantPlan,
    ElemMatchPlan,
    IPlanInterpreter,
    KeyValueOperand,
    KeyValueResolved,
    MatchPlan,
    ModPlan,
    NullCheckPlan,
    ObjectLiteral,
    OneOfPlan,
    SizePlan,
} from '@rapiq/core';
import {
    AdapterError,
    FILTER_OPERATOR_SEMANTICS,
    ITSELF,
    interpretPlan,
} from '@rapiq/core';
import {
    compareValues,
    isValueEqual,
    normalizeValue,
    resolveProperty,
    toText,
} from '../../helpers';
import type { MemoryKeyValueRegistry, MemoryKeyValueSource } from '../../key-value';
import { BINDING_ELEMENT_FLAG, BINDING_SCOPE_SEPARATOR } from './constants';
import type { ConditionEval, ValueTest } from './types';

type Resolved = KeyValueResolved<MemoryKeyValueSource>;

const MATCH_OPERATORS : Record<MatchPlan['pattern']['mode'], string> = {
    starts: 'startsWith',
    ends: 'endsWith',
    contains: 'contains',
    regex: 'regex',
};

/**
 * A stored value compared against an encoded operand: `fold` compares
 * a string case-insensitively.
 */
type OperandTest = {
    value: string,
    fold: boolean,
    admits?: (row: ObjectLiteral) => boolean,
};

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

    protected keyValues : MemoryKeyValueRegistry | undefined;

    constructor(keyValues?: MemoryKeyValueRegistry) {
        this.paths = new Set();
        this.bindingPrefix = '';
        this.fieldPrefix = '';
        this.scopeSequence = 0;
        this.keyValues = keyValues;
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
        const resolved = this.resolveKeyValue(plan.field);

        if (resolved) {
            // a row with a null value reads as null, as it mounts.
            const exists = this.keyValueExists(resolved);

            return plan.negated ? exists : this.negateEval(exists);
        }

        const base : ValueTest = (value) => normalizeValue(value) === null;
        const test = plan.elementwise ? anyValue(base) : base;

        return this.leaf(plan.field, this.negate(test, plan.negated));
    }

    compare(plan: ComparePlan) : ConditionEval {
        const resolved = this.resolveKeyValue(plan.field);

        if (resolved) {
            if (plan.op !== 'eq') {
                throw AdapterError.operatorUnsupported(plan.op, plan.field);
            }

            const exists = this.keyValueExists(resolved, [
                this.encodeKeyValue(resolved, plan.field, plan.value, plan.caseFold),
            ]);

            return plan.negated ? this.negateEval(exists) : exists;
        }

        if (plan.op === 'eq') {
            const test = anyValue(this.buildValueEqualTest(plan.value, plan.caseFold));

            return this.leaf(plan.field, this.negate(test, plan.negated));
        }

        const range = FILTER_OPERATOR_SEMANTICS[plan.op].compare;

        return this.leaf(plan.field, this.buildCompareTest(plan.value, range.min, range.max));
    }

    oneOf(plan: OneOfPlan) : ConditionEval {
        const resolved = this.resolveKeyValue(plan.field);

        if (resolved) {
            const exists = this.keyValueExists(
                resolved,
                plan.values.map((value) => this.encodeKeyValue(resolved, plan.field, value, plan.caseFold)),
            );

            if (!plan.includesNull) {
                return plan.negated ? this.negateEval(exists) : exists;
            }

            const present = this.keyValueExists(resolved);

            return plan.negated ?
                (ctx, root) => !exists(ctx, root) && present(ctx, root) :
                (ctx, root) => exists(ctx, root) || !present(ctx, root);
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
        this.refuseKeyValue(plan.field, MATCH_OPERATORS[plan.pattern.mode]);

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
        this.refuseKeyValue(plan.field, 'mod');

        return this.leaf(plan.field, anyValue(
            (value) => typeof value === 'number' &&
                Number.isFinite(value) &&
                value % plan.divisor === plan.remainder,
        ));
    }

    size(plan: SizePlan) : ConditionEval {
        this.refuseKeyValue(plan.field, 'size');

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
        this.refuseKeyValue(plan.field, 'elemMatch');

        // a key-value relation is never a list of elements.
        if (this.keyValues && !this.fieldPrefix && this.keyValues.isRelation(plan.field)) {
            throw AdapterError.featureUnsupported('relations:key-value-join');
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
     * The key-value source serving `field`, as the SQL adapter resolves
     * it. A served name of a flat mount inside an elemMatch interior is
     * refused with `featureUnsupported('filters:key-value-elem-match')`:
     * the interior binds every leaf to one element, which an existence
     * check per name cannot express.
     */
    protected resolveKeyValue(field: string) : Resolved | undefined {
        if (!this.keyValues || field === ITSELF) {
            return undefined;
        }

        if (this.fieldPrefix) {
            const resolved = this.keyValues.resolve(this.fieldPrefix + field);

            if (resolved && typeof resolved.source.mount.relation === 'undefined') {
                throw AdapterError.featureUnsupported('filters:key-value-elem-match');
            }

            return undefined;
        }

        return this.keyValues.resolve(field);
    }

    /**
     * Refuse an operator the key-value evaluation has no form for
     * (ranges, the like family, regex, mod, size, elemMatch).
     */
    protected refuseKeyValue(field: string, operator: string) : void {
        if (this.resolveKeyValue(field)) {
            throw AdapterError.operatorUnsupported(operator, field);
        }
    }

    protected encodeKeyValue(resolved: Resolved, field: string, value: unknown, caseFold: boolean) : OperandTest {
        const operand : KeyValueOperand | undefined = resolved.source.encode(value, resolved.name);

        if (typeof operand === 'undefined') {
            throw AdapterError.keyValueInvalid(field);
        }

        return {
            value: operand.value,
            // only an original string folds: a custom encode may turn
            // `true` into 'TRUE', which must still match exactly.
            fold: caseFold && typeof value === 'string',
            admits: operand.condition && this.keyValues ?
                this.keyValues.compileCondition(operand.condition) :
                undefined,
        };
    }

    /**
     * Whether the scope entity of the key has a row of the source under
     * the stored key, matching one of `operands`, or, without operands,
     * carrying a non-null value. The scope entity is the root, or the
     * element bound to the relation path (any element of a to-many
     * relation, as a joined row).
     */
    protected keyValueExists(resolved: Resolved, operands?: OperandTest[]) : ConditionEval {
        const registry = this.keyValues as MemoryKeyValueRegistry;
        const {
            source, 
            key, 
            scope, 
        } = resolved;
        const keyColumn = source.keyColumn || 'name';
        const valueColumn = source.valueColumn || 'value';

        const matches = (row: ObjectLiteral) : boolean => {
            if (!isValueEqual(resolveProperty(row, keyColumn), key)) {
                return false;
            }

            const value = resolveProperty(row, valueColumn);

            if (!operands) {
                return value !== null;
            }

            return operands.some((operand) => {
                const equal = operand.fold && typeof value === 'string' ?
                    value.toLowerCase() === operand.value.toLowerCase() :
                    isValueEqual(value, operand.value);

                return equal && (!operand.admits || operand.admits(row));
            });
        };

        const test = (entity: unknown) => registry.rowsOf(source, entity).some(matches);

        if (scope.length === 0) {
            return (_ctx, root) => test(root);
        }

        this.registerPath(scope);

        return (ctx) => test(ctx.get(scope));
    }

    protected negateEval(input: ConditionEval) : ConditionEval {
        return (ctx, root) => !input(ctx, root);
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
