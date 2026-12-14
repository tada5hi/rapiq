/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { stringifyFieldType } from '../schema/field-type/stringify';
import type { FieldTypeMismatch } from '../schema/field-type/types';
import { isObject } from '../utils';
import { BaseError } from './base';
import { ErrorCode } from './code';
import { ErrorMessage } from './messages';
import type { SchemaErrorOptions } from './types';

export class SchemaError extends BaseError {
    public readonly mismatches : FieldTypeMismatch[] | undefined;

    constructor(message?: string | SchemaErrorOptions) {
        if (isObject(message)) {
            message.message = message.message || 'A schema error has occurred.';
        }

        super(message || 'A schema error has occurred.');

        this.mismatches = isObject(message) ? message.mismatches : undefined;
    }

    static nameUndefined() {
        return new this({
            message: 'The schema name is not defined.',
            code: ErrorCode.SCHEMA_NAME_INVALID,
        });
    }

    static notResolvable(name: string) {
        return new this({
            message: `The schema "${name}" could not be resolved.`,
            code: ErrorCode.SCHEMA_UNRESOLVABLE,
        });
    }

    static keyValidatorConflict(parameter: string) {
        return new this({
            message: `The ${parameter} schema declares both validate and validateMany.`,
            code: ErrorCode.SCHEMA_KEY_VALIDATOR_CONFLICT,
        });
    }

    static optionsConflict(first: string, second: string) {
        return new this({
            message: ErrorMessage.optionsConflict(first, second),
            code: ErrorCode.SCHEMA_OPTIONS_CONFLICT,
        });
    }

    static optionUnsupported(option: string, reason: string) {
        return new this({
            message: ErrorMessage.optionUnsupported(option, reason),
            code: ErrorCode.SCHEMA_OPTION_UNSUPPORTED,
        });
    }

    static preservedConditionPruned(relation: string, field: string) {
        return new this({
            message: `The relations validator rejected "${relation}", but the preserved filter condition on ` +
                `"${field}" traverses it. A preserved condition must not be dropped, and a rejected relation ` +
                'must not be joined: align the relations validator with the filters validator that preserved it.',
            code: ErrorCode.SCHEMA_PRESERVED_CONDITION_PRUNED,
        });
    }

    static preservedConditionNotIndexed(keys: string[]) {
        return new this({
            message: `The filter combination ${keys.join(', ')} violates the index policy, but the tree carries ` +
                'a preserved condition that must not be dropped: let the validator residual anchor a declared ' +
                'index, or enable throwOnFailure to reject the request instead.',
            code: ErrorCode.SCHEMA_PRESERVED_CONDITION_PRUNED,
        });
    }

    static validatorAsyncRequiresAsyncParser() {
        return new this({
            message: 'Asynchronous schema validators require parseAsync().',
            code: ErrorCode.SCHEMA_VALIDATOR_ASYNC_REQUIRES_ASYNC_PARSER,
        });
    }

    static keyUnknown(key: string, suggestion?: string) {
        return new this({
            message: suggestion ?
                `The schema key ${key} is unknown. Did you mean ${suggestion}?` :
                `The schema key ${key} is unknown.`,
            code: ErrorCode.KEY_UNKNOWN,
        });
    }

    static keyAmbiguous(canonical: string, alias: string) {
        return new this({
            message: `The schema keys ${canonical} and ${alias} are two spellings of ` +
                `the same parameter. Use ${canonical}.`,
            code: ErrorCode.KEY_AMBIGUOUS,
        });
    }

    /**
     * A `functions` declaration of the groups or aggregates schema that
     * cannot be normalized. Thrown at definition time, never for client input.
     */
    static functionInvalid(name: string, reason: string) {
        return new this({
            message: ErrorMessage.functionInvalid(name, reason),
            code: ErrorCode.KEY_INVALID,
        });
    }

    /**
     * A `relations.default` entry that does not name a root relation of
     * its schema. Thrown at definition time, never for client input.
     */
    static relationDefaultInvalid(name: string, reason: string) {
        return new this({
            message: ErrorMessage.relationDefaultInvalid(name, reason),
            code: ErrorCode.KEY_INVALID,
        });
    }

    /**
     * A leftover `relations.keyValue` declaration (from a variable, a
     * spread or plain JS, which the types no longer catch). Ignoring it
     * would read the side table as a plain relation, past the fields
     * hook. `name` is the first declared relation, for the migration
     * hint. Thrown at definition time, never for client input.
     */
    static relationKeyValueRemoved(name: string) {
        return new this({
            message: ErrorMessage.relationKeyValueRemoved(name),
            code: ErrorCode.KEY_UNKNOWN,
        });
    }

    /**
     * A `fields.required` entry that names no column of its record: a
     * dotted name, a wildcard, a reserved name or a relation. Thrown at
     * definition time, never for client input.
     */
    static fieldRequiredInvalid(name: string, reason: string) {
        return new this({
            message: ErrorMessage.fieldRequiredInvalid(name, reason),
            code: ErrorCode.KEY_INVALID,
        });
    }

    /**
     * A wildcard entry (`'<prefix>.*'`) that cannot be honoured: a
     * malformed one, one outside an allow-list, or one whose prefix the
     * schema also declares a relation. Thrown at definition time, never
     * for client input.
     */
    static wildcardInvalid(entry: string, reason: string) {
        return new this({
            message: ErrorMessage.wildcardInvalid(entry, reason),
            code: ErrorCode.SCHEMA_WILDCARD_INVALID,
        });
    }

    /**
     * A `types` entry that cannot be honoured: a value that is no field
     * type, a reserved key segment, or a type the key cannot carry.
     * Thrown at definition time, never for client input.
     */
    static fieldTypeInvalid(key: string, reason: string) {
        return new this({
            message: ErrorMessage.fieldTypeInvalid(key, reason),
            code: ErrorCode.SCHEMA_FIELD_TYPE_INVALID,
        });
    }

    /**
     * A source `types` are derived from that is no such source: a JSON
     * Schema that describes no object. Thrown at definition time, never
     * for client input.
     */
    static fieldTypeSourceInvalid(reason: string) {
        return new this({
            message: ErrorMessage.fieldTypeSourceInvalid(reason),
            code: ErrorCode.SCHEMA_FIELD_TYPE_INVALID,
        });
    }

    /**
     * `types` entries contradicting the columns their keys address: a
     * declared type does not narrow its column's type. Thrown by the
     * adapters' schema asserts with every mismatch collected (see
     * `collectFieldTypeMismatches`), carried as `mismatches`; never
     * for client input.
     */
    static fieldTypeMismatch(mismatches: FieldTypeMismatch[]) {
        return new this({
            message: ErrorMessage.fieldTypeMismatch(mismatches.map(
                (item) => `${item.key}: ${stringifyFieldType(item.type)} does not narrow the column type ${stringifyFieldType(item.column)}`,
            )),
            code: ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH,
            mismatches,
        });
    }

    /**
     * A filters `arrays` entry (a JSON array column) the schema also
     * declares a relation: listed there, the relation would escape the
     * relation policy and the relations hook. Thrown at definition time,
     * never for client input.
     */
    static arrayColumnRelation(name: string, declaration: string) {
        return new this({
            message: ErrorMessage.arrayColumnRelation(name, declaration),
            code: ErrorCode.KEY_INVALID,
        });
    }
}
