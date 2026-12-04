/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    ICondition,
    IFilter,
    IFilterVisitor,
    IFilters,
    IFiltersVisitor,
} from '@rapiq/core';
import {
    interpretPlan,
    planCondition,
} from '@rapiq/core';
import { MemoryKeyValueRegistry } from '../../key-value/module';
import type { Predicate } from '../../types';
import { createBoundPredicate } from './binding';
import { FiltersCompiler } from './compiler';
import type { FiltersVisitorOptions } from './types';

export class FiltersVisitor implements IFiltersVisitor<Predicate>, IFilterVisitor<Predicate> {
    protected options : FiltersVisitorOptions;

    /** @experimental */
    protected keyValues : MemoryKeyValueRegistry | undefined;

    /**
     * @param options
     * @param keyValues a registry built from `options.keyValueSources`
     * already (shared by a compiled query; experimental).
     */
    constructor(options: FiltersVisitorOptions = {}, keyValues?: MemoryKeyValueRegistry) {
        this.options = options;

        if (keyValues) {
            this.keyValues = keyValues;
        } else if (options.keyValueSources && options.keyValueSources.length > 0) {
            // row conditions are server-authored: case-sensitive.
            const visitor = new FiltersVisitor({ caseSensitive: true });

            this.keyValues = new MemoryKeyValueRegistry(
                options.keyValueSources,
                (condition) => visitor.compile(condition),
            );
        }
    }

    visitFilters(expr: IFilters) : Predicate {
        return this.compile(expr);
    }

    visitFilter(expr: IFilter) : Predicate {
        return this.compile(expr);
    }

    // -----------------------------------------------------------

    /**
     * Compile a built-in leaf or group held through {@link ICondition} into a
     * {@link Predicate}. Dispatch happens in `planCondition`, so callers holding
     * built-in output abstractly need no cast. A custom condition needs a
     * consumer that understands its semantics.
     */
    compile(expr: ICondition) : Predicate {
        const plan = planCondition(expr, { caseSensitive: this.options.caseSensitive });

        if (!plan) {
            return () => true;
        }

        const compiler = this.createCompiler();
        const evaluate = interpretPlan(plan, compiler);

        return createBoundPredicate(evaluate, compiler.paths);
    }

    protected createCompiler() : FiltersCompiler {
        return new FiltersCompiler(this.keyValues);
    }
}
