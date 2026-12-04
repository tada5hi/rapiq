/*
 * Copyright (c) 2024.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { Parameter } from '../../../constants';
import { SchemaError } from '../../../errors';
import type { KeyValueKeys, ObjectLiteral, SimpleResourceKeys } from '../../../types';
import { isRelationNameValid } from '../../../utils';
import { BaseKeyValidatableSchema } from '../../key-validatable';
import type { RelationsOptions, RelationsSchemaDescription } from './types';

/**
 * A relation name the relations options list: a resource key or a
 * key-value relation typed as the map it returns.
 */
type RelationKeys<T extends ObjectLiteral> = SimpleResourceKeys<T> | KeyValueKeys<T>;

export class RelationsSchema<
    T extends ObjectLiteral = ObjectLiteral,
    CONTEXT = any,
> extends BaseKeyValidatableSchema<RelationsOptions<T, CONTEXT>> {
    /** @internal */
    protected allowedEffective : RelationKeys<T>[] | undefined;

    constructor(input: RelationsOptions<T, CONTEXT> = {}) {
        super(input, Parameter.RELATIONS);

        this.assertDefault();

        this.allowedEffective = this.buildAllowed();
    }

    /**
     * The effective allow-list: the declared one plus every `default`
     * entry (a default is always permitted, like a fields default).
     * Undefined when neither is declared.
     */
    get allowed() : RelationKeys<T>[] | undefined {
        return this.allowedEffective;
    }

    /**
     * The relations included when the client sends none, undefined
     * when none are declared.
     */
    get default() : RelationKeys<T>[] | undefined {
        return this.options.default;
    }

    get mapping() {
        return this.options.mapping || {};
    }

    /**
     * The declared key-value relations, undefined when none are declared.
     */
    get keyValue() : RelationKeys<T>[] | undefined {
        return this.options.keyValue;
    }

    /**
     * Whether `name` is declared a key-value relation: its entries form a
     * free-form map whose keys follow `<name>.` (dots included).
     */
    isKeyValue(name: string) : boolean {
        return !!this.options.keyValue && (this.options.keyValue as string[]).includes(name);
    }

    // ---------------------------------------------------------

    /**
     * A default is applied as is, never resolved: an entry must name a
     * root relation of this schema itself, not a path or a mapping alias.
     *
     * @internal
     */
    protected assertDefault() : void {
        const { default: defaults, mapping } = this.options;

        if (typeof defaults === 'undefined') {
            return;
        }

        for (const name of defaults) {
            if (typeof name !== 'string' || !isRelationNameValid(name)) {
                throw SchemaError.relationDefaultInvalid(`${name}`, 'it is not a valid relation name');
            }

            if (name.includes('.')) {
                throw SchemaError.relationDefaultInvalid(name, 'only a root relation can be a default');
            }

            if (mapping && Object.hasOwn(mapping, name)) {
                throw SchemaError.relationDefaultInvalid(name, 'it is a mapping alias, name the relation itself');
            }
        }
    }

    /** @internal */
    protected buildAllowed() : RelationKeys<T>[] | undefined {
        const { allowed, default: defaults } = this.options;

        if (typeof defaults === 'undefined') {
            return allowed;
        }

        const output : RelationKeys<T>[] = allowed ? [...allowed] : [];

        for (const name of defaults) {
            if (!output.includes(name)) {
                output.push(name);
            }
        }

        return output;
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
            keyValue: typeof this.options.keyValue === 'undefined' ?
                null :
                [...this.options.keyValue],
            schemas: null,
        };
    }
}
