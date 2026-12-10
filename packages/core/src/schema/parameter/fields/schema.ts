/*
 * Copyright (c) 2024.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { Parameter } from '../../../constants';
import type { FieldKeys, ObjectLiteral, WildcardKeys } from '../../../types';
import {
    isPropertyNameValid,
    isReservedPropertyName,
    isUnsafeKey,
    isWildcardPrefixOf,
} from '../../../utils';
import { SchemaError } from '../../../errors';
import type { FieldsOptions, FieldsRequiredKeys, FieldsSchemaDescription } from './types';
import { BaseKeyValidatableSchema } from '../../key-validatable';
import { KeyResolutionErrorCode } from '../../resolver/constants';
import { NAME_VERDICT } from '../../resolver/verdict';
import { assertWildcardEntries } from '../../wildcard';
import { getWildcardVerdict } from '../../field-type/module';

export class FieldsSchema<
    RECORD extends ObjectLiteral = ObjectLiteral,
    CONTEXT = any,
> extends BaseKeyValidatableSchema<FieldsOptions<RECORD, CONTEXT>> {
    public default : string[];

    public defaultIsUndefined : boolean;

    public allowed : string[];

    public allowedIsUndefined : boolean;

    public required : string[];

    public requiredIsUndefined : boolean;

    public reverseMapping : Record<string, string>;

    // ---------------------------------------------------------

    constructor(input: FieldsOptions<RECORD, CONTEXT> = {}) {
        super(input, Parameter.FIELDS);

        this.allowed = [];
        this.allowedIsUndefined = true;

        this.default = [];
        this.defaultIsUndefined = true;

        this.required = [];
        this.requiredIsUndefined = true;

        this.reverseMapping = {};

        this.setDefault(this.options.default);
        this.setAllowed(this.options.allowed);
        this.setRequired(this.options.required);

        this.initReverseMapping();
    }

    // ---------------------------------------------------------

    /**
     * Check whether all fields are denied.
     */
    get allDenied() {
        return !this.allowedIsUndefined &&
            this.allowed.length === 0 &&
            !this.defaultIsUndefined &&
            this.default.length === 0;
    }

    get mapping() {
        return this.options.mapping;
    }

    // ---------------------------------------------------------

    setDefault(input?: FieldKeys<RECORD>[]) {
        if (typeof input === 'undefined') {
            this.default = [];
            this.defaultIsUndefined = true;

            return;
        }

        assertWildcardEntries(input, { forbidden: 'fields.default names what is read; list the prefix itself' });

        this.default = input;
        this.defaultIsUndefined = false;
    }

    setAllowed(input?: (FieldKeys<RECORD> | WildcardKeys<RECORD>)[]) {
        if (typeof input === 'undefined') {
            this.allowed = [];
            this.allowedIsUndefined = true;

            return;
        }

        assertWildcardEntries(input);

        this.allowed = input;
        this.allowedIsUndefined = false;
    }

    /**
     * Each entry must be one column name of the record: a dotted name,
     * a wildcard, a reserved name, a wildcard prefix of `allowed` or a
     * `mapping` alias (which would read another column than the one
     * judged) is refused. That none names a relation is checked by the
     * schema, which knows them, and again by the parser when it appends
     * the column, so a list set here later cannot slip one through.
     */
    setRequired(input?: FieldsRequiredKeys<RECORD>[]) {
        if (typeof input === 'undefined') {
            this.required = [];
            this.requiredIsUndefined = true;

            return;
        }

        for (const name of input) {
            if (!isPropertyNameValid(name) || isReservedPropertyName(name)) {
                throw SchemaError.fieldRequiredInvalid(name, 'it must be one column name of the record');
            }

            if (this.options.mapping && Object.hasOwn(this.options.mapping, name)) {
                throw SchemaError.fieldRequiredInvalid(name, 'it is a mapping alias, name the column itself');
            }

            if (this.isWildcardPrefix(name)) {
                throw SchemaError.fieldRequiredInvalid(name, 'it is a wildcard prefix, whose keys are no columns');
            }
        }

        this.required = input;
        this.requiredIsUndefined = false;
    }

    // ---------------------------------------------------------

    hasDefaults() {
        return !this.defaultIsUndefined && this.default.length > 0;
    }

    /**
     * Whether `name` is declared as a wildcard prefix (`'attributes.*'` in
     * `allowed` for `attributes`): `name` alone is then a whole-prefix
     * read, whose keys are only known once loaded.
     */
    isWildcardPrefix(name: string) : boolean {
        return isWildcardPrefixOf(this.allowed, name);
    }

    // ---------------------------------------------------------

    /**
     * Serialize the declared constraints. Arrays are cloned, so a
     * consumer mutating the description never touches the schema.
     */
    describe() : FieldsSchemaDescription {
        return {
            default: this.defaultIsUndefined ? null : [...this.default],
            allowed: this.allowedIsUndefined ? null : [...this.allowed],
            required: this.requiredIsUndefined ? null : [...this.required],
        };
    }

    // ---------------------------------------------------------

    /**
     * Check whether a name exists for a group.
     *
     * @param name
     */
    isValid(
        name: string,
    ): boolean {
        if (!this.allowedIsUndefined) {
            const index = this.allowed.indexOf(name);

            if (index !== -1 || this.isWildcardPrefix(name)) {
                return true;
            }
        }

        if (!this.defaultIsUndefined) {
            const index = this.default.indexOf(name);

            if (index !== -1) {
                return true;
            }
        }

        if (
            this.allowedIsUndefined &&
            this.defaultIsUndefined
        ) {
            return isPropertyNameValid(name);
        }

        return false;
    }

    /**
     * Whether a read of `key` is within the lists: what {@link isValid}
     * accepts, or a key below a wildcard entry of `allowed`
     * (`'attributes.*'` covers `attributes.team`, a valid free-form key).
     * `key` is canonical (no alias mapping applies); a reserved segment
     * (`__proto__`, `constructor`, `prototype`) is never covered, and a
     * strict schema without lists covers nothing.
     */
    covers(key: string) : boolean {
        if (isUnsafeKey(key)) {
            return false;
        }

        // undeclared lists permit any valid name unless strict, as the
        // parser's verdict does.
        if (this.allowedIsUndefined && this.defaultIsUndefined) {
            return !this.strict && isPropertyNameValid(key);
        }

        // a wildcard match is judged first, as the resolver does: an
        // invalid key below a prefix is refused even when listed.
        const wildcard = this.allowedIsUndefined ?
            undefined :
            getWildcardVerdict(this.allowed, key);

        if (typeof wildcard !== 'undefined') {
            return wildcard;
        }

        return this.isValid(key);
    }

    /**
     * @internal
     */
    override [NAME_VERDICT](name: string, options: { strict: boolean }) : KeyResolutionErrorCode | undefined {
        if (this.allowedIsUndefined && this.defaultIsUndefined) {
            if (options.strict) {
                return KeyResolutionErrorCode.KEY_NOT_PERMITTED;
            }

            return isPropertyNameValid(name) ?
                undefined :
                KeyResolutionErrorCode.KEY_INVALID;
        }

        return this.isValid(name) ?
            undefined :
            KeyResolutionErrorCode.KEY_NOT_PERMITTED;
    }

    // ---------------------------------------------------------

    protected initReverseMapping() {
        if (typeof this.options.mapping === 'undefined') {
            return;
        }

        this.reverseMapping = this.buildReverseRecord(this.options.mapping);
    }

    private buildReverseRecord(
        record: Record<string, string>,
    ) : Record<string, string> {
        const output : Record<string, string> = {};

        for (const [key, value] of Object.entries(record)) {
            output[value] = key;
        }

        return output;
    }
}
