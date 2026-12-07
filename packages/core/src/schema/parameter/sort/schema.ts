/*
 * Copyright (c) 2024.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { Parameter } from '../../../constants';
import type { ObjectLiteral } from '../../../types';
import { isPropertyNameValid } from '../../../utils';
import type {
    SortsOptions,
    SortsSchemaDescription,
} from './types';
import { BaseKeyValidatableSchema } from '../../key-validatable';
import { KeyResolutionErrorCode } from '../../resolver/constants';
import { NAME_VERDICT } from '../../resolver/verdict';
import { assertWildcardEntries } from '../../wildcard';

export class SortsSchema<
    T extends ObjectLiteral = ObjectLiteral,
    CONTEXT = any,
> extends BaseKeyValidatableSchema<SortsOptions<T, CONTEXT>> {
    public default : Record<string, any>;

    public defaultKeys : string[];

    public defaultIsUndefined : boolean;

    public allowed : string[];

    public allowedIsUndefined : boolean;

    public indexes : string[][];

    public indexesIsUndefined : boolean;

    public indexed : boolean;

    // ---------------------------------------------------------

    constructor(input: SortsOptions<T, CONTEXT> = {}) {
        super(input, Parameter.SORTS);

        this.allowed = [];
        this.allowedIsUndefined = true;

        this.default = {};
        this.defaultKeys = [];
        this.defaultIsUndefined = true;

        this.indexes = [];
        this.indexesIsUndefined = true;
        this.indexed = this.options.indexed ?? false;

        this.buildDefault();
        this.buildAllowed();
    }

    // ---------------------------------------------------------

    get mapping() : Record<string, string> | undefined {
        return this.options.mapping;
    }

    /**
     * Relations a sort key may traverse; `undefined` falls back to
     * `relations.allowed` of the owning schema.
     */
    get relations() : string[] | undefined {
        return this.options.relations;
    }

    // ---------------------------------------------------------

    /**
     * Serialize the declared constraints. Arrays and records are
     * cloned, so a consumer mutating the description never touches
     * the schema. An allow-list derived from `default` keys (see
     * {@link SortsSchema.buildAllowed}) serializes like a declared one.
     */
    describe() : SortsSchemaDescription {
        return {
            allowed: this.allowedIsUndefined ? null : [...this.allowed],
            default: this.defaultIsUndefined ? null : { ...this.default },
            indexed: this.indexed,
            relations: this.relations ? [...this.relations] : null,
        };
    }

    /**
     * @internal
     */
    override [NAME_VERDICT](name: string, options: { strict: boolean }) : KeyResolutionErrorCode | undefined {
        if (this.allowedIsUndefined) {
            if (options.strict) {
                return KeyResolutionErrorCode.KEY_NOT_PERMITTED;
            }

            return isPropertyNameValid(name) ?
                undefined :
                KeyResolutionErrorCode.KEY_INVALID;
        }

        return this.allowed.includes(name) ?
            undefined :
            KeyResolutionErrorCode.KEY_NOT_PERMITTED;
    }

    // ---------------------------------------------------------

    setIndexes(input?: string[][]) {
        if (typeof input === 'undefined') {
            this.indexes = [];
            this.indexesIsUndefined = true;

            return;
        }

        this.indexes = input;
        this.indexesIsUndefined = false;
    }

    // ---------------------------------------------------------

    protected buildDefault() {
        if (!this.options.default) {
            this.default = {};
            this.defaultKeys = [];
            this.defaultIsUndefined = true;

            return;
        }

        const keys = Object.keys(this.options.default);

        assertWildcardEntries(keys, { forbidden: 'sorts.default names the keys sorted by' });

        this.default = this.options.default;
        this.defaultKeys = keys;
        this.defaultIsUndefined = false;
    }

    protected buildAllowed() {
        if (typeof this.options.allowed === 'undefined') {
            if (typeof this.options.default !== 'undefined') {
                const flatten = this.options.default;
                const allowed = Object.keys(flatten);

                if (allowed.length > 0) {
                    this.allowed = allowed;
                    this.allowedIsUndefined = false;

                    return;
                }
            }

            this.allowed = [];
            this.allowedIsUndefined = true;

            return;
        }

        assertWildcardEntries(this.options.allowed);

        this.allowed = this.options.allowed;
        this.allowedIsUndefined = false;
    }
}
