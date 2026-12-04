/*
 * Copyright (c) 2025-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { MergeError } from '../../../errors';
import type { ICondition } from '../../filters';
import { and } from '../../filters/helpers';
import type { IField } from '../record';
import { Field } from '../record';
import { FieldOperator } from '../../../schema';
import {
    isWildcardKey,
    isWildcardPrefixOf,
    matchWildcard,
} from '../../../utils';
import type { IFields, IFieldsVisitor } from './types';

type FieldsExecuteOptions = {
    default: string[],
    allowed: string[],
};

/**
 * Compose two key gates of one name: a key is exposed only if both keep
 * it. Either side absent (or both the same instance) yields the other.
 */
function composeKeyGates(
    left: ICondition | undefined,
    right: ICondition | undefined,
) : ICondition | undefined {
    if (!left || !right || left === right) {
        return left || right;
    }

    return and(left, right);
}

export class Fields implements IFields {
    readonly value : IField[];

    constructor(value : IField[] = []) {
        this.value = value;
    }

    accept<R>(visitor: IFieldsVisitor<R>): R {
        return visitor.visitFields(this);
    }

    /**
     * Keyed by name, left/receiver priority; order = first occurrence.
     * Immutable — returns a new collection.
     *
     * A name collision that would discard a value gate (see
     * `IField.valueGate`) throws a typed MergeError instead: a gate is a
     * server-authored authorization decision, and dropping it silently
     * would widen disclosure. The surviving node keeping the identical
     * condition instance is fine; anything else refuses. Filters express
     * the same protection differently: a preserved condition stays atomic
     * through `Filters.merge()` because a filter can be combined as a
     * conjunct while a field is either gated or not.
     *
     * A key gate (`IField.keyGate`) survives from either side: when both
     * occurrences carry one, they compose with `and()`, so a loaded key is
     * exposed only if both keep it.
     */
    merge(other: IFields) : IFields {
        const output : IField[] = [];

        const seen = new Map<string, number>();

        for (const item of [...this.value, ...other.value]) {
            const position = seen.get(item.name);

            if (typeof position !== 'undefined') {
                const survivor = output[position] as IField;
                const valueGate = item.valueGate ?? item.condition;

                if (
                    typeof valueGate !== 'undefined' &&
                    valueGate !== (survivor.valueGate ?? survivor.condition)
                ) {
                    throw MergeError.fieldsConditionDiscarded(item.name);
                }

                if (item.keyGate && item.keyGate !== survivor.keyGate) {
                    output[position] = new Field(
                        survivor.name,
                        survivor.operator,
                        survivor.valueGate ?? survivor.condition,
                        composeKeyGates(survivor.keyGate, item.keyGate),
                    );
                }

                continue;
            }

            seen.set(item.name, output.length);
            output.push(item);
        }

        return new Fields(output);
    }

    /**
     * Extract field set, with includes and excludes.
     *
     * A wildcard entry of `allowed` (`'attributes.*'`) admits every name
     * below its prefix and the prefix itself (a whole-prefix read), but
     * names no key, so it never expands into the projection. An excluded
     * key below a whole-prefix read of the result is kept as an exclusion
     * (`-attributes.salary`): it subtracts from the keys the read loads.
     *
     * @param options
     */
    execute(options: FieldsExecuteOptions) : IFields {
        const includes : string[] = [];
        const excludes : string[] = [];
        const explicates : string[] = [];

        for (const item of this.value) {
            if (item.operator === FieldOperator.EXCLUDE) {
                excludes.push(item.name);
            } else if (item.operator === FieldOperator.INCLUDE) {
                includes.push(item.name);
            } else {
                explicates.push(item.name);
            }
        }

        if (
            options.default.length === 0 &&
            options.allowed.length === 0
        ) {
            if (explicates.length > 0) {
                return new Fields(this.toUnique(explicates).map((item) => this.rebuild(item)));
            }

            return new Fields(this.toUnique(includes).map((item) => this.rebuild(item)));
        }

        const output : string[] = [];

        this.applyExplicates(output, explicates, options);

        if (output.length === 0) {
            output.push(...options.default);
        }

        this.applyIncludes(output, includes, options);

        if (output.length === 0) {
            output.push(...options.allowed.filter((name) => !isWildcardKey(name)));
        }

        const projected = this.applyExcludes(
            this.toUnique(output),
            excludes,
        );

        return new Fields([
            ...projected.map((el) => this.rebuild(el)),
            ...this.toUnique(excludes)
                .filter((name) => {
                    const match = matchWildcard(options.allowed, name);

                    return !!match && projected.includes(match.prefix);
                })
                .map((name) => new Field(name, FieldOperator.EXCLUDE)),
        ]);
    }

    /**
     * Whether the schema lists `name`: in `default` or `allowed`, or below
     * (or as the prefix of) a wildcard entry of `allowed`.
     */
    protected isListed(name: string, options: FieldsExecuteOptions) : boolean {
        return options.default.includes(name) ||
            options.allowed.includes(name) ||
            isWildcardPrefixOf(options.allowed, name) ||
            !!matchWildcard(options.allowed, name);
    }

    /**
     * Rebuild the resolved field `name`. The include/exclude operator is
     * deliberately consumed (execute() resolves it), but a value gate
     * is orthogonal metadata and must survive, so a gated field cannot
     * lose its gate by being run through the projection resolver.
     *
     * A name listed more than once keeps the key gate of every occurrence:
     * they compose with `and()`, as on merge.
     */
    protected rebuild(name: string) : IField {
        const sources = this.value.filter((item) => item.name === name);
        const source = sources[0];

        const keyGate = sources.reduce<ICondition | undefined>(
            (output, item) => composeKeyGates(output, item.keyGate),
            undefined,
        );

        return new Field(name, undefined, source?.valueGate ?? source?.condition, keyGate);
    }

    protected toUnique(input: string[]) : string[] {
        return Array.from(new Set([...input]));
    }

    protected applyExplicates(
        input: string[],
        explicates: string[],
        options: FieldsExecuteOptions,
    ) {
        for (const explicate of explicates) {
            if (this.isListed(explicate, options)) {
                input.push(explicate);
            }
        }
    }

    protected applyIncludes(
        input: string[],
        includes: string[],
        options: FieldsExecuteOptions,
    ) {
        for (const include of includes) {
            if (this.isListed(include, options)) {
                input.push(include);
            }
        }
    }

    protected applyExcludes(
        input: string[],
        excludes: string[],
    ) : string[] {
        for (const exclude of excludes) {
            const index = input.findIndex((item) => item === exclude);

            if (index === -1) {
                continue;
            }

            input.splice(index, 1);
        }

        return input;
    }
}
