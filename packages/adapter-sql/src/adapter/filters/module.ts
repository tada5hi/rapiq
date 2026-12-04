import type { FiltersContainerOptions } from './types';
/*
 * Copyright (c) 2025-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError } from '@rapiq/core';
import { createKeyValueSourceRegistry } from '../key-value/table/module';

import type { RelationsAdapter } from '../relations';
import { FiltersBaseAdapter } from './base';

export class FiltersAdapter extends FiltersBaseAdapter {
    protected options: FiltersContainerOptions;

    // -----------------------------------------------------------

    constructor(
        relations: RelationsAdapter,
        options: FiltersContainerOptions,
    ) {
        super(relations);
        this.options = options;

        if (options.keyValueSources) {
            this.setKeyValueSourceRegistry(createKeyValueSourceRegistry(options.keyValueSources));
        }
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

    child() : this {
        // the registry arrives through setChildAttributes; building
        // it again from the options would only be thrown away.
        const child = new FiltersAdapter(
            this.relations as unknown as RelationsAdapter,
            { ...this.options, keyValueSources: undefined },
        );

        this.setChildAttributes(child);

        return child as this;
    }
}
