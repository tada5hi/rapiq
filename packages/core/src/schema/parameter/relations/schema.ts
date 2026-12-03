/*
 * Copyright (c) 2024.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { arrayToPath } from 'pathtrace';
import { Parameter } from '../../../constants';
import type { ObjectLiteral } from '../../../types';
import { toIssuePath } from '../../../utils';
import { BaseKeyValidatableSchema } from '../../key-validatable';
import type { RelationsOptions, RelationsSchemaDescription } from './types';

export class RelationsSchema<
    T extends ObjectLiteral = ObjectLiteral,
    CONTEXT = any,
> extends BaseKeyValidatableSchema<RelationsOptions<T, CONTEXT>> {
    constructor(input: RelationsOptions<T, CONTEXT> = {}) {
        super(input, Parameter.RELATIONS);
    }

    /**
     * The effective allow-list: the declared one plus every `default`
     * entry and its parents (a default is always permitted, like a
     * fields default).
     * Undefined when neither is declared.
     */
    get allowed() : string[] | undefined {
        const { allowed, default: defaults } = this.options;

        if (typeof defaults === 'undefined') {
            return allowed;
        }

        const output : string[] = allowed ? [...allowed] : [];

        // a default is included with its parents, so they count too.
        for (const name of defaults) {
            const segments = toIssuePath(name);

            for (let i = 1; i <= segments.length; i++) {
                const path = arrayToPath(segments.slice(0, i));

                if (!output.includes(path)) {
                    output.push(path);
                }
            }
        }

        return output;
    }

    /**
     * The relations included when the client sends none, undefined
     * when none are declared.
     */
    get default() : string[] | undefined {
        return this.options.default;
    }

    get mapping() {
        return this.options.mapping || {};
    }

    /**
     * The declared keyed relations, undefined when none are declared.
     */
    get keyed() : string[] | undefined {
        return this.options.keyed;
    }

    /**
     * Whether `name` is declared a keyed relation: its entries form a
     * free-form map whose keys follow `<name>.` (dots included).
     */
    isKeyed(name: string) : boolean {
        return !!this.options.keyed && this.options.keyed.includes(name);
    }

    // ---------------------------------------------------------

    /**
     * Serialize the declared constraints. The array is cloned, so a
     * consumer mutating the description never touches the schema.
     * The `schemas` target map is composed by {@link Schema.describe},
     * since the schema mapping lives on the parent schema.
     */
    describe() : RelationsSchemaDescription {
        const { allowed } = this;

        return {
            allowed: typeof allowed === 'undefined' ?
                null :
                [...allowed],
            default: typeof this.options.default === 'undefined' ?
                null :
                [...this.options.default],
            keyed: typeof this.options.keyed === 'undefined' ?
                null :
                [...this.options.keyed],
            schemas: null,
        };
    }
}
