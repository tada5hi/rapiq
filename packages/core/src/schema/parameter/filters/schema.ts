/*
 * Copyright (c) 2024.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, IFilter } from '../../../parameter';
import type {
    MaybeAsync,
    ObjectLiteral,
    SimpleKeys,
    WildcardKeys,
} from '../../../types';
import type { IndexedMode } from '../../indexes';
import type {
    FiltersOptions,
    FiltersSchemaDescription,
} from './types';
import { SchemaError } from '../../../errors';
import { isPathDeclared, isPropertyNameValid } from '../../../utils';
import { BaseSchema } from '../../base';
import { KeyResolutionErrorCode } from '../../resolver/constants';
import { NAME_VERDICT } from '../../resolver/verdict';
import { assertWildcardEntries } from '../../wildcard';

export class FiltersSchema<
    T extends ObjectLiteral = ObjectLiteral,
    CONTEXT = any,
> extends BaseSchema<FiltersOptions<T, CONTEXT>> {
    public default : ICondition | undefined;

    public defaultIsUndefined : boolean;

    public allowed : string[];

    public allowedIsUndefined : boolean;

    public caseSensitive : string[];

    public caseSensitiveIsUndefined : boolean;

    public indexes : string[][];

    public indexesIsUndefined : boolean;

    public indexed : IndexedMode | false;

    // ---------------------------------------------------------

    constructor(input: FiltersOptions<T> = {}) {
        super(input);

        this.allowed = [];
        this.allowedIsUndefined = true;

        this.default = undefined;
        this.defaultIsUndefined = true;

        this.caseSensitive = [];
        this.caseSensitiveIsUndefined = true;

        this.indexes = [];
        this.indexesIsUndefined = true;
        this.indexed = this.options.indexed === true ?
            'anchor' :
            (this.options.indexed || false);

        this.setDefault(this.options.default);
        this.setAllowed(this.options.allowed);
        this.setCaseSensitive(this.options.caseSensitive);

        this.assertArrays();
    }

    /**
     * An `arrays` entry is a JSON array column, never a relation: one this
     * schema's own `relations` option also lists is refused, since the
     * resolver would otherwise read it as a column and skip its relation
     * gating. The owning schema checks its relation declarations as well.
     */
    protected assertArrays() : void {
        const { arrays, relations } = this.options;

        if (!arrays || !relations) {
            return;
        }

        for (const name of arrays) {
            if (isPathDeclared(name, relations)) {
                throw SchemaError.arrayColumnRelation(name, 'filters.relations');
            }
        }
    }

    // ---------------------------------------------------------

    get mapping() {
        return this.options.mapping;
    }

    /**
     * Relations a filter key may traverse; `undefined` falls back to
     * `relations.allowed` of the owning schema.
     */
    get relations() : string[] | undefined {
        return this.options.relations;
    }

    /**
     * JSON array columns an array operator may target; `undefined` when
     * undeclared (every non-relation target is permitted unless strict).
     */
    get arrays() : string[] | undefined {
        return this.options.arrays;
    }

    /**
     * Fields whose filter values the URL dialects keep as strings
     * (no scalar coercion); `undefined` when undeclared.
     */
    get strings() : string[] | undefined {
        return this.options.strings;
    }

    // ---------------------------------------------------------

    hasDefaults() {
        return !this.defaultIsUndefined;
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

    /**
     * Serialize the declared constraints. Arrays are cloned, so a
     * consumer mutating the description never touches the schema.
     */
    describe() : FiltersSchemaDescription {
        return {
            allowed: this.allowedIsUndefined ? null : [...this.allowed],
            caseSensitive: this.caseSensitiveIsUndefined ? null : [...this.caseSensitive],
            indexed: this.indexed,
            relations: this.relations ? [...this.relations] : null,
            arrays: this.arrays ? [...this.arrays] : null,
            strings: this.strings ? [...this.strings] : null,
        };
    }

    // ---------------------------------------------------------

    hasValidator() {
        return typeof this.options.validate !== 'undefined';
    }

    validate(input: IFilter, context: CONTEXT) : MaybeAsync<ICondition | undefined> {
        if (typeof this.options.validate === 'undefined') {
            return input;
        }

        return this.options.validate(input, context);
    }

    // ---------------------------------------------------------

    setDefault(input?: ICondition) {
        this.default = input;
        this.defaultIsUndefined = !input;
    }

    setAllowed(input?: (SimpleKeys<T> | WildcardKeys<T>)[]) {
        if (typeof input === 'undefined') {
            this.allowed = [];
            this.allowedIsUndefined = true;

            return;
        }

        assertWildcardEntries(input);

        this.allowed = input;
        this.allowedIsUndefined = false;
    }

    setCaseSensitive(input?: SimpleKeys<T>[]) {
        if (typeof input === 'undefined') {
            this.caseSensitive = [];
            this.caseSensitiveIsUndefined = true;

            return;
        }

        this.caseSensitive = input;
        this.caseSensitiveIsUndefined = false;
    }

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
}
