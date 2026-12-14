/*
 * Copyright (c) 2023.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

export enum ErrorCode {
    NONE = 'none',

    /**
     * One or more parts of the input were rejected. The code of an aggregated
     * parse failure: what was rejected, and why, is in `error.issues`: a
     * request can violate several policies at once, and naming one of them on
     * the error would describe a subset of what went wrong.
     */
    INPUT_REJECTED = 'inputRejected',

    INPUT_INVALID = 'inputInvalid',

    SYNTAX_INVALID = 'syntaxInvalid',

    KEY_INVALID = 'keyInvalid',

    KEY_PATH_INVALID = 'keyPathInvalid',

    KEY_NOT_ALLOWED = 'keyNotAllowed',

    KEY_PATH_NOT_ALLOWED = 'keyPathNotAllowed',

    KEY_VALUE_INVALID = 'keyValueInvalid',

    KEY_VALIDATE_REJECTED = 'keyValidateRejected',

    KEY_UNKNOWN = 'keyUnknown',

    /**
     * A filter value the declared type of its field cannot read
     * (`eq(age, 'abc')` on an `integer` field).
     */
    FILTER_VALUE_TYPE_INVALID = 'filterValueTypeInvalid',

    /**
     * A filter operator the declared type of its field does not support
     * (`startsWith` on an `integer` field).
     */
    FILTER_OPERATOR_TYPE_INVALID = 'filterOperatorTypeInvalid',

    KEY_AMBIGUOUS = 'keyAmbiguous',

    KEY_COMBINATION_NOT_INDEXED = 'keyCombinationNotIndexed',

    LIMIT_EXCEEDED = 'limitExceeded',

    OPERATOR_UNSUPPORTED = 'operatorUnsupported',

    FEATURE_UNSUPPORTED = 'featureUnsupported',

    FIELDS_CONDITION_DISCARDED = 'fieldsConditionDiscarded',

    CONDITION_DETACHED = 'conditionDetached',

    CODEC_UNRESOLVABLE = 'codecUnresolvable',

    SCHEMA_ENTITY_INDEX_MISMATCH = 'schemaEntityIndexMismatch',

    SCHEMA_ENTITY_MISMATCH = 'schemaEntityMismatch',

    /**
     * A `types` entry that cannot be honoured: a value that is no field
     * type, a reserved key segment, or a type its key cannot carry (a
     * filters arrays entry other than `json`).
     */
    SCHEMA_FIELD_TYPE_INVALID = 'schemaFieldTypeInvalid',

    /**
     * `types` entries contradicting the columns their keys address (an
     * adapter's schema assert); the error's `mismatches` lists them.
     */
    SCHEMA_FIELD_TYPE_MISMATCH = 'schemaFieldTypeMismatch',

    SCHEMA_KEY_VALIDATOR_CONFLICT = 'schemaKeyValidatorConflict',

    SCHEMA_NAME_INVALID = 'schemaNameInvalid',

    /**
     * Two options of one call that exclude each other (the parse
     * options `schema` and `types`). A server error, never client input.
     */
    SCHEMA_OPTIONS_CONFLICT = 'schemaOptionsConflict',

    /**
     * An option the called parser cannot apply (`types` on the
     * expression filters parser). A server error, never client input.
     */
    SCHEMA_OPTION_UNSUPPORTED = 'schemaOptionUnsupported',

    SCHEMA_PRESERVED_CONDITION_PRUNED = 'schemaPreservedConditionPruned',

    SCHEMA_UNRESOLVABLE = 'schemaUnresolvable',

    SCHEMA_VALIDATOR_ASYNC_REQUIRES_ASYNC_PARSER = 'schemaValidatorAsyncRequiresAsyncParser',

    SCHEMA_WILDCARD_INVALID = 'schemaWildcardInvalid',
}
