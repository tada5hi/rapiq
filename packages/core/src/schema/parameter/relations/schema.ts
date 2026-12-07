/*
 * Copyright (c) 2024.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { Parameter } from '../../../constants';
import { SchemaError } from '../../../errors';
import type { ObjectLiteral, SimpleResourceKeys } from '../../../types';
import { assertKnownInputKeys, isPathAllowed, isRelationNameValid } from '../../../utils';
import { BaseKeyValidatableSchema } from '../../key-validatable';
import { KeyResolutionErrorCode } from '../../resolver/constants';
import { NAME_VERDICT } from '../../resolver/verdict';
import type { RelationsOptions, RelationsSchemaDescription } from './types';

const RELATIONS_INPUT_KEYS = [
    'name',
    'throwOnFailure',
    'strict',
    'schemaMapping',
    'allowed',
    'default',
    'includeParents',
    'mapping',
    'pathMapping',
    'validate',
    'validateMany',
];

export class RelationsSchema<
    T extends ObjectLiteral = ObjectLiteral,
    CONTEXT = any,
> extends BaseKeyValidatableSchema<RelationsOptions<T, CONTEXT>> {
    /** @internal */
    protected allowedEffective : SimpleResourceKeys<T>[] | undefined;

    constructor(input: RelationsOptions<T, CONTEXT> = {}) {
        super(input, Parameter.RELATIONS);

        this.assertInputKeys();
        this.assertDefault();

        this.allowedEffective = this.buildAllowed();
    }

    /**
     * The effective allow-list: the declared one plus every `default`
     * entry (a default is always permitted, like a fields default).
     * Undefined when neither is declared.
     */
    get allowed() : SimpleResourceKeys<T>[] | undefined {
        return this.allowedEffective;
    }

    /**
     * The relations included when the client sends none, undefined
     * when none are declared.
     */
    get default() : SimpleResourceKeys<T>[] | undefined {
        return this.options.default;
    }

    get mapping() {
        return this.options.mapping || {};
    }

    // ---------------------------------------------------------

    /**
     * Refuse an option this schema does not understand, as the schema
     * refuses an unknown top-level key: an ignored option silently
     * changes what a client may read. A leftover `keyValue` gets its
     * migration hint: ignored, it would turn the side table into a plain
     * relation whose rows (keys the fields hook denies included) an
     * include reads.
     *
     * @internal
     */
    protected assertInputKeys() : void {
        const options = this.options as RelationsOptions<T, CONTEXT> & { keyValue?: unknown };

        if (Object.hasOwn(options, 'keyValue')) {
            const names = Array.isArray(options.keyValue) ? options.keyValue : [];

            throw SchemaError.relationKeyValueRemoved(typeof names[0] === 'string' ? names[0] : 'attributes');
        }

        assertKnownInputKeys(
            options,
            RELATIONS_INPUT_KEYS,
            (key) => SchemaError.keyUnknown(key),
        );
    }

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
    protected buildAllowed() : SimpleResourceKeys<T>[] | undefined {
        const { allowed, default: defaults } = this.options;

        if (typeof defaults === 'undefined') {
            return allowed;
        }

        const output : SimpleResourceKeys<T>[] = allowed ? [...allowed] : [];

        for (const name of defaults) {
            if (!output.includes(name)) {
                output.push(name);
            }
        }

        return output;
    }

    // ---------------------------------------------------------

    /**
     * @internal
     */
    override [NAME_VERDICT](name: string, options: { strict: boolean }) : KeyResolutionErrorCode | undefined {
        const { allowed } = this;

        if (typeof allowed === 'undefined') {
            if (options.strict) {
                return KeyResolutionErrorCode.KEY_NOT_PERMITTED;
            }

            return isRelationNameValid(name) ?
                undefined :
                KeyResolutionErrorCode.KEY_INVALID;
        }

        return isPathAllowed(name, allowed) ?
            undefined :
            KeyResolutionErrorCode.KEY_NOT_PERMITTED;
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
            schemas: null,
        };
    }
}
