/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isObject } from '../utils';
import { BaseError } from './base';
import { ErrorCode } from './code';
import { ErrorMessage } from './messages';
import type { BaseErrorOptions } from './types';

export class SchemaError extends BaseError {
    constructor(message?: string | BaseErrorOptions) {
        if (isObject(message)) {
            message.message = message.message || 'A schema error has occurred.';
        }

        super(message || 'A schema error has occurred.');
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
     * A key gate (a condition verdict of the fields hook for
     * `'<prefix>.*'`) on a whole-prefix read the schema projects without
     * a request (its `default` or `allowed` expansion). No adapter
     * applies a key gate yet, so the read cannot be served; the client
     * did not ask for it, so this is no client error. Thrown at parse
     * time.
     */
    static keyGateUnsupported(key: string) {
        return new this({
            message: `The fields hook answered a key gate for the whole-prefix read ${key}, which the schema ` +
                'projects without a request, but no adapter applies a key gate yet: answer true or false ' +
                'for its wildcard entry, or name the keys instead.',
            code: ErrorCode.FEATURE_UNSUPPORTED,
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
