/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Parameter } from '../../constants';
import type { IRelations } from '../../parameter';
import type { IIssueCollector } from '../../parser/issue';
import type { PendingKeyValidation } from '../../parser/parameter/types';
import type { ObjectLiteral } from '../../types';
import type { FieldType } from '../field-type';
import type {
    AggregatesSchema,
    FieldsSchema,
    FiltersSchema,
    GroupsSchema,
    PaginationSchema,
    RelationsSchema,
    SortsSchema,
} from '../parameter';
import type { KeyResolutionErrorCode } from './constants';
import type { ResolutionScope } from './module';

export type ParameterSchema<
    P extends `${Parameter}`,
    RECORD extends ObjectLiteral = ObjectLiteral,
> = P extends `${Parameter.FIELDS}` ?
    FieldsSchema<RECORD> :
    P extends `${Parameter.FILTERS}` ?
        FiltersSchema<RECORD> :
        P extends `${Parameter.PAGINATION}` ?
            PaginationSchema :
            P extends `${Parameter.RELATIONS}` ?
                RelationsSchema<RECORD> :
                P extends `${Parameter.SORTS}` | `${Parameter.SORT}` ?
                    SortsSchema<RECORD> :
                    P extends `${Parameter.GROUPS}` ?
                        GroupsSchema<RECORD> :
                        P extends `${Parameter.AGGREGATES}` ?
                            AggregatesSchema<RECORD> :
                            never;

export type KeyResolutionSuccess<
    P extends `${Parameter}`,
    RECORD extends ObjectLiteral = ObjectLiteral,
> = {
    success: true,
    /**
     * Canonical (alias-resolved) leaf field name.
     */
    name: string,
    /**
     * Canonical relation path segments; empty for own attributes.
     */
    path: string[],
    /**
     * Scope governing the leaf: `this` for local keys,
     * a descendant scope for dotted keys.
     */
    scope: ResolutionScope<P, RECORD>,
};

export type KeyResolutionFailure = {
    success: false,
    code: KeyResolutionErrorCode,
    /**
     * Raw input key.
     */
    input: string,
    /**
     * Canonical offending token (path segment or leaf name).
     */
    segment?: string,
};

export type KeyResolution<
    P extends `${Parameter}`,
    RECORD extends ObjectLiteral = ObjectLiteral,
> = KeyResolutionSuccess<P, RECORD> | KeyResolutionFailure;

/**
 * What an element scope (the interior of an array operator on a target
 * that is no registered relation) admits:
 *
 * - `array`: a JSON array column listed in the filters `arrays` option
 *   (or any target of an unbound scope); every valid (dotted) key is an
 *   opaque path into the element.
 * - `relation`: a declared relation whose schema is not registered, or a
 *   target the schema does not declare at all (it may be a relation the
 *   schema never declared); a single-segment key is a column of the
 *   element, a dotted key would join on from it and is refused
 *   (`schemaUnresolvable`).
 */
export type ElementScopeMode = 'array' | 'relation';

export type ResolutionScopeContext = {
    /**
     * Parsed relations governing which relation segments may be entered.
     */
    relations?: IRelations,
    /**
     * Failure-policy override: takes precedence over the schema-level setting.
     */
    throwOnFailure?: boolean,
    /**
     * Failure policy for KEY RESOLUTION alone (allow-list and traversal
     * verdicts), taking precedence over {@link throwOnFailure} there and
     * nowhere else.
     *
     * For a dialect whose resolution cannot drop: the expression parser
     * forces it, because an expression cannot be partially reinterpreted.
     * That says nothing about whether a relations validator declining a
     * relation should fail the request, which stays the caller's
     * `throwOnFailure`, the same separation the filters leaf validator makes
     * with its own override.
     */
    resolutionThrowOnFailure?: boolean,
    /**
     * Strict-mode override: takes precedence over the schema-level setting.
     * Under strict mode a parameter without an explicit allow-list rejects
     * every client key instead of falling back to the syntactic name check.
     */
    strict?: boolean,
    /**
     * Relation-authorization ledger. When present, every relation a resolved key
     * traverses (and a relation targeted directly, e.g. by `$size`/`$elemMatch`)
     * is appended as a {@link PendingKeyValidation} obligation, so the caller can
     * evaluate the relations validate hook once per distinct relation and prune
     * the dependent keys. Absent: resolution records nothing.
     */
    obligationSink?: PendingKeyValidation[],
    /**
     * Trace of the parse this scope resolves for. When present, a failed
     * resolution records its verdict as an issue and returns the failure
     * verdict even under `throwOnFailure`; the owning parse call raises the
     * whole trace once every parameter has been seen. Absent: failures throw
     * where they are found.
     */
    issueCollector?: IIssueCollector,
    /**
     * Field types of a filters parse that names no schema, keyed like
     * `Schema.types` by the full key from the root (an exact entry, or
     * a wildcard entry `'<prefix>.*'`). They type the filter values and
     * impose no key rule. Refused together with a schema
     * (`SCHEMA_OPTIONS_CONFLICT`), which declares its own.
     */
    types?: Record<string, FieldType>,
};
