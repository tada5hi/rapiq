import type { FiltersContainerOptions } from './types';
/*
 * Copyright (c) 2025-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError } from '@rapiq/core';

import type { RelationsAdapter } from '../relations';
import { FiltersBaseAdapter } from './base';

type FiltersAdapterConstructor<T> = new (relations: RelationsAdapter, options: FiltersContainerOptions) => T;

export class FiltersAdapter extends FiltersBaseAdapter {
    protected options: FiltersContainerOptions;

    // -----------------------------------------------------------

    constructor(
        relations: RelationsAdapter,
        options: FiltersContainerOptions,
    ) {
        super(relations);
        this.options = options;
    }

    // -----------------------------------------------------------

    rootAlias() : string | undefined {
        return this.options.rootAlias;
    }

    paramPlaceholder(index: number) {
        return this.options.paramPlaceholder(index);
    }

    escapeField(field: string) : string {
        return this.options.escapeField(field);
    }

    override isRegexpSupported() : boolean {
        return typeof this.options.regexp !== 'undefined';
    }

    regexp(field: string, placeholder: string, ignoreCase: boolean) : string {
        if (!this.options.regexp) {
            throw AdapterError.featureUnsupported('regexp');
        }

        return this.options.regexp(field, placeholder, ignoreCase);
    }

    override caseFoldLike(input: string) : string {
        if (this.options.caseFoldLike) {
            return this.options.caseFoldLike(input);
        }

        return this.caseFold(input);
    }

    override isLikeBracketWildcard() : boolean {
        return !!this.options.likeBracketWildcard;
    }

    override mod(field: string, divisorPlaceholder: string, remainderPlaceholder: string) : string {
        if (!this.options.mod) {
            throw AdapterError.featureUnsupported('filters:mod');
        }

        return this.options.mod(field, divisorPlaceholder, remainderPlaceholder);
    }

    override castText(input: string) : string {
        return this.options.castText?.(input) ?? super.castText(input);
    }

    override caseFold(input: string) : string {
        if (this.options.caseFold) {
            return this.options.caseFold(input);
        }

        return super.caseFold(input);
    }

    // -----------------------------------------------------------

    /**
     * A child of the same class: a subclass (one mapping names through
     * `resolveFieldName`, say) renders its children too. A subclass
     * changing the constructor's signature overrides `child()` and
     * `createDetached()`.
     */
    child() : this {
        // the resolvers arrive through setChildAttributes.
        const child = new (this.constructor as FiltersAdapterConstructor<this>)(
            this.relations as unknown as RelationsAdapter,
            this.options,
        );

        this.setChildAttributes(child);

        return child;
    }

    /**
     * A fresh adapter of the same class and dialect without a root
     * alias, numbering its placeholders from 1.
     */
    protected override createDetached() : FiltersAdapter {
        return new (this.constructor as FiltersAdapterConstructor<FiltersAdapter>)(
            this.relations as unknown as RelationsAdapter,
            { ...this.options, rootAlias: undefined },
        );
    }
}
