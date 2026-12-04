/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { MAX_TRAVERSAL_DEPTH, Parameter } from '../../constants';
import {
    ErrorCode,
    ErrorMessage,
    buildIssue,
} from '../../errors';
import type { IssueInput, ParseError } from '../../errors';
import type { IRelations } from '../../parameter';
import type { IIssueCollector } from '../../parser/issue';
import { PARAMETER_ERROR_CLASSES } from '../../parser/issue/constants';
import type { PendingKeyValidation } from '../../parser/parameter/types';
import type { ObjectLiteral } from '../../types';
import {
    applyMapping,
    hasOwnProperty,
    isFreeFormKeyValid,
    isPathAllowed,
    isPropertyNameValid,
    isRelationNameValid,
    isReservedPropertyName,
    isUnsafeKey,
    isWildcardPrefixOf,
    matchWildcard,
    toIssuePath,
} from '../../utils';
import { Schema } from '../module';
import {
    AggregatesSchema,
    FieldsSchema,
    FiltersSchema,
    GroupsSchema,
    PaginationSchema,
    RelationsSchema,
    SortsSchema,
} from '../parameter';
import type { SchemaRegistry } from '../registry';
import { KeyResolutionErrorCode } from './constants';
import type {
    ElementScopeMode,
    KeyResolution,
    KeyResolutionFailure,
    ParameterSchema,
    ResolutionScopeContext,
} from './types';
import type { Issue } from '@ebec/core';
import { arrayToPath } from 'pathtrace';

const PARAMETER_SCHEMA_CLASSES = {
    [Parameter.FIELDS]: FieldsSchema,
    [Parameter.FILTERS]: FiltersSchema,
    [Parameter.PAGINATION]: PaginationSchema,
    [Parameter.RELATIONS]: RelationsSchema,
    [Parameter.SORTS]: SortsSchema,
    [Parameter.SORT]: SortsSchema,
    [Parameter.GROUPS]: GroupsSchema,
    [Parameter.AGGREGATES]: AggregatesSchema,
} as const;

/**
 * How a key-resolution verdict reads on both failure channels: the
 * {@link ErrorCode} and message text a thrown error carries, and the issue a
 * collecting parse records instead.
 */
const KEY_RESOLUTION_FAILURES : Record<KeyResolutionErrorCode, {
    code: `${ErrorCode}`,
    message: (name: string) => string,
}> = {
    [KeyResolutionErrorCode.KEY_INVALID]: {
        code: ErrorCode.KEY_INVALID,
        message: ErrorMessage.keyInvalid,
    },
    [KeyResolutionErrorCode.KEY_NOT_PERMITTED]: {
        code: ErrorCode.KEY_NOT_ALLOWED,
        message: ErrorMessage.keyNotPermitted,
    },
    [KeyResolutionErrorCode.PATH_NOT_PERMITTED]: {
        code: ErrorCode.KEY_PATH_NOT_ALLOWED,
        message: ErrorMessage.keyPathNotPermitted,
    },
    [KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE]: {
        code: ErrorCode.KEY_PATH_INVALID,
        message: ErrorMessage.keyPathInvalid,
    },
};

/**
 * Upper bound for relation traversal. Mapping aliases may expand at every
 * level, so a cyclic mapping/schemaMapping configuration could otherwise
 * recurse without ever consuming input.
 */
const MAX_DEPTH = MAX_TRAVERSAL_DEPTH;

type ResolutionScopeOptions<
    P extends `${Parameter}`,
    RECORD extends ObjectLiteral = ObjectLiteral,
> = {
    registry: SchemaRegistry,
    parameter: P,
    schema: ParameterSchema<P, RECORD>,
    bound: boolean,
    base?: Schema<RECORD>,
    rootBase?: Schema<RECORD>,
    rootSchema?: ParameterSchema<P, RECORD>,
    relations?: IRelations,
    segment?: string,
    path?: string[],
    obligationSink?: PendingKeyValidation[],
    issueCollector?: IIssueCollector,
    depth?: number,
    throwOnFailure?: boolean,
    resolutionThrowOnFailure?: boolean,
    strict?: boolean,
    element?: ElementScopeMode,
    keyValue?: boolean,
};

/**
 * An immutable handle on one parameter of one schema, under one failure policy.
 *
 * Owns the shared resolution pipeline every parser previously duplicated:
 * schema-input normalization, alias mapping, allow-list verdicts,
 * relation-path traversal through the registry (schemaMapping-aware)
 * and the throw-vs-drop failure policy including error-class selection.
 */
export class ResolutionScope<
    P extends `${Parameter}`,
    RECORD extends ObjectLiteral = ObjectLiteral,
> {
    readonly parameter: P;

    /**
     * The resolved parameter sub-schema — escape hatch for parameter quirks.
     */
    readonly schema: ParameterSchema<P, RECORD>;

    /**
     * The parameter sub-schema this scope chain STARTED from. A descended
     * scope with no registered child schema falls back to an empty one, so
     * the original is kept: for a bare (base-less) relations sub-schema it
     * is the only authorization authority there is, and it has to govern
     * every hop rather than the first one alone.
     */
    protected rootSchema: ParameterSchema<P, RECORD>;

    /**
     * Parsed relations governing which relation segments may be entered.
     */
    readonly relations: IRelations | undefined;

    /**
     * Canonical (alias-resolved) relation segment this scope was entered through,
     * undefined for root scopes.
     */
    readonly segment: string | undefined;

    /**
     * Canonical (alias-resolved) relation path from the parameter root to this
     * scope (root: `[]`). Drives absolute obligation/prune paths across the
     * grouping recursion — see {@link relationObligations}.
     */
    readonly path: string[];

    protected registry: SchemaRegistry;

    protected base: Schema<RECORD> | undefined;

    /**
     * The parameter root record schema, propagated unchanged through descents.
     * The anchor {@link relationObligations} walks to reach the relations
     * sub-schema governing each traversed segment.
     */
    protected rootBase: Schema<RECORD> | undefined;

    /**
     * Relation-authorization ledger this scope records into on every successful
     * {@link resolveKey}; propagated to descendants. Undefined for scopes whose
     * caller does not authorize relations.
     */
    protected obligationSink: PendingKeyValidation[] | undefined;

    /**
     * Trace of the parse this scope resolves for; propagated to descendants.
     * Present: {@link fail} records its verdict and lets the parse continue on
     * the drop path, and the owning parse call raises the whole trace at the
     * end. Absent (a scope built outside a parse): failures throw where they
     * are found, as they always did.
     */
    readonly issueCollector: IIssueCollector | undefined;

    protected bound: boolean;

    protected depth: number;

    protected throwOnFailureContext: boolean | undefined;

    /**
     * Key-resolution policy a dialect forces on this scope, overriding
     * {@link throwOnFailureContext} for allow-list and traversal verdicts
     * alone.
     */
    protected resolutionThrowOnFailureContext: boolean | undefined;

    protected strictContext: boolean | undefined;

    /**
     * Set when this scope addresses the elements of an array operator's
     * target that is no registered relation (#1005). An element scope
     * describes no record and never consults the registry: under `array`
     * (a JSON array column) a dotted key is an opaque element sub-path,
     * checked for identifier validity alone; under `relation` (a declared
     * relation whose schema is not registered) only single-segment keys
     * resolve, since a dotted one would join on from the related row.
     */
    protected element: ElementScopeMode | undefined;

    /**
     * Set when this scope was entered through a key-value relation of the root
     * record ({@link isKeyValueRelation}): the rest of a key is one free-form
     * name of the relation's map, dots included, validated per segment.
     * Unlike an element scope it keeps the obligation ledger, the root
     * anchor and the relation path, so the key-value relation stays gated by
     * the relation hooks. It admits no further relation descent, no array
     * operator and no sort.
     */
    protected keyValue: boolean;

    // ---------------------------------------------------------

    protected constructor(options: ResolutionScopeOptions<P, RECORD>) {
        this.registry = options.registry;
        this.parameter = options.parameter;
        this.schema = options.schema;
        this.rootSchema = options.rootSchema ?? options.schema;
        this.bound = options.bound;
        this.base = options.base;
        this.rootBase = options.rootBase;
        this.relations = options.relations;
        this.segment = options.segment;
        this.path = options.path ?? [];
        this.obligationSink = options.obligationSink;
        this.issueCollector = options.issueCollector;
        this.depth = options.depth ?? 0;
        this.throwOnFailureContext = options.throwOnFailure;
        this.resolutionThrowOnFailureContext = options.resolutionThrowOnFailure;
        this.strictContext = options.strict;
        this.element = options.element;
        this.keyValue = options.keyValue ?? false;
    }

    // ---------------------------------------------------------

    /**
     * Effective failure policy for key resolution: the dialect's forced one
     * ({@link ResolutionScopeContext.resolutionThrowOnFailure}) ?? context
     * override ?? schema setting ?? false.
     */
    get throwOnFailure() : boolean {
        return this.resolutionThrowOnFailureContext ??
            this.throwOnFailureContext ??
            this.schema.throwOnFailure ??
            false;
    }

    /**
     * Failure policy governing relation authorization for this scope's record:
     * the call-time override, backed by the relations sub-schema's own
     * `throwOnFailure` (schema-level intent), the same
     * `throwOnFailure ?? schema.relations.throwOnFailure ?? false` the query
     * pass applies, so standalone and query parses agree.
     *
     * Deliberately blind to {@link throwOnFailure}'s forced half: a dialect
     * that cannot resolve keys partially (expression) must still *drop* an
     * unauthorized relation unless the caller or the relations schema opts
     * into throwing.
     */
    get relationsThrowOnFailure() : boolean {
        if (typeof this.throwOnFailureContext !== 'undefined') {
            return this.throwOnFailureContext;
        }

        if (this.rootBase) {
            return this.rootBase.relations.throwOnFailure ?? false;
        }

        // mirrors relationObligationForTerminal: a bare relations
        // sub-schema carries its own failure policy.
        if (this.parameter === Parameter.RELATIONS) {
            return (this.rootSchema as RelationsSchema<RECORD>).throwOnFailure ?? false;
        }

        return false;
    }

    /**
     * Effective strict policy: context override ?? schema setting ?? false.
     * Under strict mode a parameter without an explicit allow-list rejects
     * every client key instead of falling back to the syntactic name check.
     */
    get strict() : boolean {
        return this.strictContext ?? this.schema.strict ?? false;
    }

    // ---------------------------------------------------------

    /**
     * Entry point. Normalizes every schema input shape
     * (registry name | Schema | parameter sub-schema | undefined → empty schema)
     * and binds the parse context.
     */
    static for<
        P extends `${Parameter}`,
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        registry: SchemaRegistry,
        parameter: P,
        schema?: string | Schema<RECORD> | ParameterSchema<P, RECORD>,
        context: ResolutionScopeContext = {},
    ) : ResolutionScope<P, RECORD> {
        let base : Schema<RECORD> | undefined;
        let parameterSchema : ParameterSchema<P, RECORD>;

        if (typeof schema === 'string' || schema instanceof Schema) {
            base = registry.getOrFail(schema);
            parameterSchema = base[parameter] as ParameterSchema<P, RECORD>;
        } else if (schema instanceof PARAMETER_SCHEMA_CLASSES[parameter as Parameter]) {
            parameterSchema = schema as ParameterSchema<P, RECORD>;
        } else {
            parameterSchema = buildEmptyParameterSchema<P, RECORD>(parameter);
        }

        // the record anchor for relation-authorization obligations: the bound
        // schema, or the one the parameter sub-schema names (registered).
        let rootBase = base;

        if (!rootBase && parameterSchema.name) {
            rootBase = registry.get(parameterSchema.name);
        }

        return new ResolutionScope<P, RECORD>({
            registry,
            parameter,
            schema: parameterSchema,
            bound: typeof schema !== 'undefined',
            base,
            rootBase,
            relations: context.relations,
            throwOnFailure: context.throwOnFailure,
            resolutionThrowOnFailure: context.resolutionThrowOnFailure,
            strict: context.strict,
            obligationSink: context.obligationSink,
            issueCollector: context.issueCollector,
        });
    }

    /**
     * An element scope (see {@link descendElement}) under the failure
     * policy of `current`: the interior of an array operator addressing
     * the element itself (`ITSELF`, arrays of arrays), which is never a
     * relation. `segment` names the array the element scope was entered
     * through, extending the issue path of a failure inside it. `mode`
     * defaults to the mode of `current` when it is an element scope itself
     * (a nested interior never widens), otherwise to `array`.
     */
    static forElement<
        P extends `${Parameter}`,
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        current: ResolutionScope<P, RECORD>,
        segment?: string,
        mode?: ElementScopeMode,
    ) : ResolutionScope<P, RECORD> {
        return new ResolutionScope<P, RECORD>({
            registry: current.registry,
            parameter: current.parameter,
            schema: buildEmptyParameterSchema<P, RECORD>(current.parameter),
            bound: false,
            element: current.element ?? mode ?? 'array',
            segment,
            path: typeof segment === 'undefined' ?
                current.path :
                [...current.path, segment],
            issueCollector: current.issueCollector,
            depth: current.depth + 1,
            // the effective policies, so a schema-level setting of
            // `current` survives the empty element schema.
            throwOnFailure: current.throwOnFailureContext ?? current.schema.throwOnFailure,
            resolutionThrowOnFailure: current.resolutionThrowOnFailureContext,
            strict: current.strict,
        });
    }

    // ---------------------------------------------------------

    /**
     * Resolve a raw client key (local "title", aliased "abc" or dotted "items.title").
     * Applies mapping aliases, checks the allow-list (or the property-name pattern when
     * no allow-list is set) and for dotted keys walks the relation path through the
     * registry honoring schemaMapping — validating the leaf against the target schema.
     *
     * Throws the parameter's ParseError subclass instead of returning `{ success: false }`
     * when the effective failure policy is set.
     *
     * `relationTarget` marks the key as an array operator's target
     * (`size`, `elemMatch`, `all`): a leaf that is a relation is then gated
     * by {@link checkRelationTarget}, and any other leaf by
     * {@link checkArrayTarget}, before any authorization obligation is
     * recorded, so a rejected relation never reaches the relations hook.
     */
    resolveKey(
        key: string,
        raw: string = key,
        options: { relationTarget?: boolean } = {},
    ) : KeyResolution<P, RECORD> {
        if (this.element) {
            return this.resolveElementKey(key, raw, options);
        }

        if (this.keyValue) {
            return this.resolveKeyValueKey(key, raw, options);
        }

        const reserved = this.checkReservedKey(key, raw);

        if (reserved) {
            return reserved;
        }

        const mapped = this.mapKey(key);

        const wildcard = this.resolveWildcardKey(mapped, key, raw, options);

        if (wildcard) {
            return wildcard;
        }

        const separatorIndex = mapped.indexOf('.');

        if (separatorIndex === -1) {
            const code = this.checkKeyValueLeaf(mapped) ??
                this.checkName(mapped);

            if (code) {
                return this.fail(code, key, mapped, raw);
            }

            if (options.relationTarget) {
                const failure = this.checkKeyValueTarget(mapped, key) ??
                    this.checkRelationTarget(mapped, key) ??
                    this.checkArrayTarget(mapped, key);

                if (failure) {
                    return failure;
                }
            }

            // resolution reached the leaf: record the authorization obligations
            // for the relations it traversed (this scope's absolute path) plus a
            // leaf that is itself a relation (an array operator's target). This
            // is the single choke point — every dialect resolves through here, so
            // no join source can silently escape the relations gate.
            this.recordObligations(mapped);

            return {
                success: true,
                name: mapped,
                path: [],
                scope: this,
            };
        }

        const segment = mapped.substring(0, separatorIndex);
        const rest = mapped.substring(separatorIndex + 1);

        const child = this.descendSegment(segment, key, raw);

        if (!(child instanceof ResolutionScope)) {
            return child;
        }

        const resolved = child.resolveKey(rest, raw, options);

        if (!resolved.success) {
            return { ...resolved, input: key };
        }

        return {
            success: true,
            name: resolved.name,
            path: [segment, ...resolved.path],
            scope: resolved.scope,
        };
    }

    /**
     * Report a violation this scope's parameter found on its own (an input of
     * the wrong shape, an unparseable value, a limit above the maximum)
     * rather than one key resolution decided.
     *
     * Same policy as {@link resolveKey}: nothing at all while the policy
     * drops, and under a throwing one recorded into the parse's trace when
     * there is one (the owning call raises it once every parameter has been
     * seen), thrown here when there is not. The caller always continues on its
     * drop path; whether that path's result is ever observed is the trace's
     * decision, not the caller's.
     */
    refuse(input: {
        code: `${ErrorCode}`,
        message: string,
        /**
         * Canonical position, defaulting to this scope's relation path.
         */
        path?: string[],
        key?: string,
        input?: unknown,
        /**
         * Policy override, for a site governed by another sub-schema's
         * failure policy than its own scope's.
         */
        throwOnFailure?: boolean,
    }) : void {
        const throwOnFailure = input.throwOnFailure ?? this.throwOnFailure;

        if (!throwOnFailure) {
            return;
        }

        const issue : IssueInput = {
            code: input.code,
            parameter: this.parameter,
            path: input.path ?? [...this.path],
            message: input.message,
        };

        if (typeof input.key !== 'undefined') {
            issue.key = input.key;
        }

        if (Object.hasOwn(input, 'input')) {
            issue.received = input.input;
        }

        if (this.issueCollector) {
            this.issueCollector.add(issue);

            return;
        }

        const ErrorClass = PARAMETER_ERROR_CLASSES[
            this.parameter as `${Parameter}`
        ];

        throw new ErrorClass({
            code: input.code,
            message: input.message,
            issues: [
                buildIssue(issue),
            ],
        });
    }

    /**
     * Enter a relation: checks the (alias-resolved) segment against the permitted
     * relations, resolves the child schema via the registry (schemaMapping-aware,
     * starting from the schema instance when available), extracts the child
     * relations sub-tree and returns a child scope inheriting the failure policy.
     *
     * A mapping alias may expand to a dotted path — every segment is walked,
     * and the returned scope reports the full relative path as its segment.
     *
     * `optional` marks a descent whose target may legitimately not be a
     * relation at all: an array operator's interior (`elemMatch`) addresses
     * the elements of whatever it names, so "no schema for this key" is an
     * answer, not a violation, and is returned as a bare verdict without
     * being thrown or recorded. Every other failure stays a failure.
     *
     * `gated: false` skips the schema relation policy
     * ({@link checkRelationPolicy}) for an internal lookup over a tree the
     * server already accepted, e.g. reading the indexes or sort defaults
     * of the schema governing a resolved path: a server-authored residual
     * may legitimately traverse a relation no client may name (#1001).
     */
    descend(
        key: string,
        options: { optional?: boolean, gated?: boolean } = {},
    ) : ResolutionScope<P, RECORD> | KeyResolutionFailure {
        if (this.element) {
            return ResolutionScope.forElement(this, key);
        }

        if (this.keyValue) {
            return this.fail(KeyResolutionErrorCode.PATH_NOT_PERMITTED, key, key);
        }

        const reserved = this.checkReservedKey(key, key);

        if (reserved) {
            return reserved;
        }

        const mapped = this.mapKey(key);
        const gated = options.gated ?? true;

        // a wildcard prefix holds keys, never related records: nothing to
        // enter, and no violation either, since the keys below it resolve
        // through resolveKey.
        if (this.isWildcardName(mapped)) {
            return {
                success: false,
                code: KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE,
                input: key,
                segment: toIssuePath(mapped)[0] as string,
            };
        }

        const separatorIndex = mapped.indexOf('.');

        if (separatorIndex === -1) {
            return this.descendSegment(mapped, key, key, options.optional, gated);
        }

        const segments = mapped.split('.');

        let scope = this.descendSegment(segments[0] as string, key, key, options.optional, gated);

        for (const segment of segments.slice(1)) {
            if (!(scope instanceof ResolutionScope)) {
                return scope;
            }

            scope = scope.descendSegment(segment, key, key, options.optional, gated);
        }

        if (!(scope instanceof ResolutionScope)) {
            return scope;
        }

        return scope.withSegment(mapped);
    }

    /**
     * Record the relation-authorization obligations of entering this scope
     * (every relation on its absolute path), for a caller that projects
     * names of this scope without resolving a key in it: the fields parser
     * expands the related schema's `default` / `allowed` names below a
     * relation group the client named, even when no name of the group
     * resolves. Those names auto-join the relation like a resolved key
     * would, so the relation clears the same gate.
     *
     * For the dialect parsers only, not a stable API. It stays in the
     * declarations because the parser packages consume it across the
     * package boundary.
     *
     * @experimental
     */
    recordTraversal() : void {
        if (this.obligationSink) {
            this.obligationSink.push(...this.relationObligations([]));
        }
    }

    /**
     * A group key whose alias lands inside a key-value relation of this scope
     * (`custom` mapped to `attributes.app`): the key-value scope, entered like
     * through {@link descend}, and the key prefix (`app`) the keys of the
     * group continue. Undefined when the key does not land inside one, so
     * the caller descends as usual.
     *
     * For the dialect parsers only, not a stable API. It stays in the
     * declarations because the parser packages consume it across the
     * package boundary.
     *
     * @experimental
     */
    descendKeyValuePrefix(key: string) : {
        scope: ResolutionScope<P, RECORD> | KeyResolutionFailure,
        prefix: string,
    } | undefined {
        // a reserved client key is no prefix: `descend` refuses it.
        if (this.element || this.keyValue || isUnsafeKey(key)) {
            return undefined;
        }

        const mapped = this.mapKey(key);
        const separatorIndex = mapped.indexOf('.');

        if (separatorIndex === -1) {
            return undefined;
        }

        const head = mapped.substring(0, separatorIndex);

        if (!this.isKeyValueRelation(head)) {
            return undefined;
        }

        return {
            scope: this.descendSegment(head, key, key),
            prefix: mapped.substring(separatorIndex + 1),
        };
    }

    /**
     * The bound scope of the relation `name`, a canonical (resolved,
     * alias-free) leaf of this scope, or `undefined` when it binds no
     * registered schema (a key-value relation, an array column, a column
     * or a relation whose schema is not registered).
     *
     * A lookup over a tree the parse already accepted, for dispatching a
     * per-schema hook: no relation policy is consulted and nothing is
     * recorded or thrown.
     *
     * Called by the filters validation driver (core's
     * `applyFiltersSchemaValidation`) to find the schema owning a leaf.
     *
     * @internal
     */
    lookupRelation(name: string) : ResolutionScope<P, RECORD> | undefined {
        if (
            this.element ||
            this.keyValue ||
            this.depth >= MAX_DEPTH ||
            this.isKeyValueRelation(name) ||
            this.isNestedKeyValueRelation(name) ||
            this.isWildcardPrefix(name) ||
            this.isArrayColumn(name) ||
            this.checkSegment(name)
        ) {
            return undefined;
        }

        // optional and ungated: every remaining failure comes back as a
        // bare verdict, never recorded or thrown.
        const child = this.descendSegment(name, name, name, true, false);

        if (child instanceof ResolutionScope && child.bound) {
            return child;
        }

        return undefined;
    }

    /**
     * The scope owning the canonical (resolved, alias-free) key `key` of
     * this scope: its relation segments are walked through
     * {@link lookupRelation} (no policy check, nothing recorded or
     * thrown) for as long as each binds a registered schema. The walk
     * stops at a key-value relation, whose keys belong to this record
     * under the full name, and at any segment binding no schema, so the
     * owner is the deepest schema the key provably reaches. `name` is the
     * key relative to the owner, `path` the relation segments walked.
     *
     * Called by the filters validation driver only.
     *
     * @internal
     */
    lookupOwner(key: string) : {
        scope: ResolutionScope<P, RECORD>,
        name: string,
        path: string[]
    } {
        // eslint-disable-next-line @typescript-eslint/no-this-alias
        let scope : ResolutionScope<P, RECORD> = this;
        let name = key;
        const path : string[] = [];

        let separatorIndex = name.indexOf('.');

        while (separatorIndex !== -1) {
            const segment = name.substring(0, separatorIndex);
            const child = scope.lookupRelation(segment);

            if (!child) {
                break;
            }

            scope = child;
            path.push(segment);
            name = name.substring(separatorIndex + 1);
            separatorIndex = name.indexOf('.');
        }

        return {
            scope,
            name,
            path,
        };
    }

    /**
     * The scope governing the interior of an array operator (`size`,
     * `elemMatch`, `all`) on the (alias-resolved) leaf `name` of this scope.
     *
     * A relation whose target schema is registered binds the interior to
     * that schema, gated per hop exactly like a dotted path ({@link descend}).
     * Every other target yields an element scope, so an interior key can
     * never reach a relation around the schema policy (#1005): an `array`
     * one for a JSON array column listed in the filters `arrays` option (or
     * any target of an unbound scope), a `relation` one, admitting no dotted
     * key, for every other target: a declared relation whose schema is not
     * registered, or a target the schema does not declare at all. The interior of an element
     * scope keeps its mode. A relation refused by the policy comes back as
     * the failure, recorded or thrown under this scope's failure policy.
     */
    descendElement(name: string) : ResolutionScope<P, RECORD> | KeyResolutionFailure {
        const keyValueFailure = this.checkKeyValueTarget(name, name);

        if (keyValueFailure) {
            return keyValueFailure;
        }

        if (this.element || this.isArrayColumn(name)) {
            return ResolutionScope.forElement(this, name);
        }

        if (this.depth >= MAX_DEPTH) {
            // the descent would answer schemaUnresolvable before the
            // relation policy is consulted: a relation is refused here
            // rather than read as an element scope that skips the policy.
            if (this.isRelationLeaf(name)) {
                return this.fail(KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE, name, name);
            }

            return ResolutionScope.forElement(this, name, this.undeclaredElementMode());
        }

        // `name` is a resolved, canonical leaf: descending it through
        // descend() would apply the mapping a second time, so a chained
        // alias (`x` -> `items`, `items` -> `realm`) would bind the
        // interior to the wrong schema.
        const verdict = this.descendSegment(name, name, name, true);

        if (verdict instanceof ResolutionScope) {
            // an unbound root descends by registry name and may land on a
            // registered schema; a name nothing describes stays an element.
            return verdict.bound ?
                verdict :
                ResolutionScope.forElement(this, name);
        }

        // no schema for this target: an answer, not a violation.
        if (verdict.code === KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE) {
            return ResolutionScope.forElement(this, name, this.undeclaredElementMode());
        }

        return verdict;
    }

    /**
     * The mode of the interior of an array operator on a target this
     * scope does not declare as a JSON array column (the filters `arrays`
     * option) and whose schema is not registered. Such a target may be a
     * relation the schema never declared, and the SQL backends join every
     * dotted interior key from it, so a bound scope admits no dotted key
     * there (`relation`). Only an unbound scope, which gates no key at any
     * depth, keeps the opaque `array` interior.
     *
     * @internal
     */
    protected undeclaredElementMode() : ElementScopeMode {
        return this.isUnbound() ? 'array' : 'relation';
    }

    /**
     * Gate a resolved leaf `name` that an array operator (`size`,
     * `elemMatch`, `all`) targets and that is not a relation of this
     * scope's record (a relation is governed by {@link checkRelationTarget}).
     * Such a target must be a JSON array column: one listed in the filters
     * `arrays` option, or, while that option is undeclared, any column
     * unless the scope is strict. Refused with `keyNotPermitted`.
     *
     * Returns `undefined` when permitted, always for an unbound or element
     * scope and for parameters other than filters, otherwise the failure,
     * recorded or thrown under this scope's failure policy.
     */
    checkArrayTarget(name: string, input: string = name) : KeyResolutionFailure | undefined {
        if (
            this.element ||
            this.isUnbound() ||
            this.parameter !== Parameter.FILTERS ||
            this.isRelationLeaf(name)
        ) {
            return undefined;
        }

        const { arrays } = this.schema as FiltersSchema<RECORD>;

        if (typeof arrays === 'undefined') {
            if (!this.strict) {
                return undefined;
            }
        } else if (arrays.includes(name)) {
            return undefined;
        }

        return this.fail(KeyResolutionErrorCode.KEY_NOT_PERMITTED, input, name);
    }

    /**
     * Resolve a key inside an element scope; nothing is recorded as a
     * relation obligation. Under `array` the whole (dotted) key is one
     * opaque element sub-path and only identifier validity is checked.
     * Under `relation` a single-segment key passes the same name check an
     * unbound scope applies. In both modes a reserved name (`__proto__`,
     * `constructor`, `prototype`) is `keyInvalid`. A dotted key is refused with
     * `schemaUnresolvable`, the verdict the same path gets at the top
     * level: the related schema is not registered, so no hop from it can
     * be gated. For the same reason an array-operator target
     * (`relationTarget`) is refused there too: the related row's fields
     * are unknown, so the target may be a relation the backend would join.
     */
    protected resolveElementKey(
        key: string,
        raw: string,
        options: { relationTarget?: boolean } = {},
    ) : KeyResolution<P, RECORD> {
        if (this.element === 'relation') {
            const separatorIndex = key.indexOf('.');

            if (options.relationTarget && separatorIndex === -1) {
                return this.fail(KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE, key, key, raw);
            }

            if (separatorIndex !== -1) {
                return this.fail(
                    KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE,
                    key,
                    key.substring(0, separatorIndex),
                    raw,
                );
            }

            // the element scope consults no allow-list, so a reserved name
            // (`__proto__`, `constructor`, `prototype`) is refused here, as
            // in the key-value resolver, before it can reach a backend or an
            // in-memory object as a property key.
            const code = isReservedPropertyName(key) ?
                KeyResolutionErrorCode.KEY_INVALID :
                this.checkName(key);

            if (code) {
                return this.fail(code, key, key, raw);
            }

            return {
                success: true,
                name: key,
                path: [],
                scope: this,
            };
        }

        // escape-aware split; the round trip catches the empty segments
        // (`a..b`, `a.`, `.a`) the split drops. A reserved segment is
        // refused like in the key-value resolver.
        const segments = toIssuePath(key);
        const invalid = segments.some(
            (segment) => !isPropertyNameValid(segment) || isReservedPropertyName(segment),
        ) || arrayToPath(segments) !== key;

        if (segments.length === 0 || invalid) {
            return this.fail(KeyResolutionErrorCode.KEY_INVALID, key, undefined, raw);
        }

        return {
            success: true,
            name: key,
            path: [],
            scope: this,
        };
    }

    /**
     * Resolve the rest of a key below a key-value relation: one free-form name,
     * dots included, each segment a valid, non-reserved key-value key segment
     * ({@link isFreeFormKeyValid}; the round trip
     * catches the empty segments `a..b`, `a.` the split drops). Under the
     * relations parameter the rest would be a relation below the key-value one
     * and is refused (`pathNotPermitted`); an array operator target is
     * refused (`keyNotPermitted`), since a key-value entry is no array. A
     * resolved key records the obligation of the key-value relation itself.
     *
     * @internal
     */
    protected resolveKeyValueKey(
        key: string,
        raw: string,
        options: { relationTarget?: boolean } = {},
    ) : KeyResolution<P, RECORD> {
        if (this.parameter === Parameter.RELATIONS) {
            return this.fail(KeyResolutionErrorCode.PATH_NOT_PERMITTED, key, key, raw);
        }

        // a reserved name (`__proto__`, `constructor`, `prototype`) would
        // reach the prototype once the key becomes a key of the mounted map.
        if (!isFreeFormKeyValid(key)) {
            return this.fail(KeyResolutionErrorCode.KEY_INVALID, key, undefined, raw);
        }

        if (options.relationTarget) {
            return this.fail(KeyResolutionErrorCode.KEY_NOT_PERMITTED, key, undefined, raw);
        }

        if (this.obligationSink) {
            this.obligationSink.push(...this.relationObligations([]));
        }

        return {
            success: true,
            name: key,
            path: [],
            scope: this,
        };
    }

    /**
     * The wildcard allow-list entries (`'<prefix>.*'`) of this scope's
     * parameter: fields, filters and sorts declare them in `allowed`.
     * An element or key-value scope, and every other parameter, has none.
     *
     * @internal
     */
    protected get wildcards() : readonly string[] {
        if (this.element || this.keyValue) {
            return [];
        }

        switch (this.parameter as `${Parameter}`) {
            case Parameter.FIELDS:
            case Parameter.FILTERS:
            case Parameter.SORTS:
            case Parameter.SORT:
                return (this.schema as FieldsSchema<RECORD> | FiltersSchema<RECORD> | SortsSchema<RECORD>).allowed;
            default:
                return [];
        }
    }

    /**
     * Whether `name`, a canonical (alias-resolved) leaf of this scope, is
     * a wildcard prefix (`attributes`, with `'attributes.*'` allowed): a
     * whole-prefix read under the fields parameter.
     */
    isWildcardPrefix(name: string) : boolean {
        return isWildcardPrefixOf(this.wildcards, name);
    }

    /**
     * Whether the raw client key `key` (alias-mapped here) is a wildcard
     * prefix of this scope or lies below one: `attributes.app.theme`, or
     * an alias landing inside a prefix (`custom.theme`, with `custom`
     * mapped to `attributes.app`). Such a key is a key of this scope's
     * level, everything after the prefix being one free-form name: a
     * dialect keeps it whole instead of grouping it by its dotted path,
     * and resolves it through {@link resolveKey}. A reserved segment is
     * left for {@link resolveKey} to refuse.
     *
     * For the dialect parsers only, not a stable API. It stays in the
     * declarations because the parser packages consume it across the
     * package boundary.
     *
     * @experimental
     */
    isWildcardPath(key: string) : boolean {
        if (this.wildcards.length === 0) {
            return false;
        }

        return this.isWildcardName(this.mapKey(key));
    }

    /**
     * Whether the canonical (alias-resolved) name `name` is a wildcard
     * prefix of this scope or lies below one.
     *
     * @experimental
     */
    isWildcardName(name: string) : boolean {
        return this.isWildcardPrefix(name) ||
            !!matchWildcard(this.wildcards, name);
    }

    /**
     * Resolve the canonical (alias-resolved) key `mapped` against the
     * wildcard entries of this scope: everything after `<prefix>.` is one
     * free-form key, dots included (`attributes.app.theme` is the key
     * `app.theme`), each segment a valid, non-reserved free-form key
     * segment. Unlike a key-value relation the prefix is no relation: the
     * key resolves in this scope under its full name, records only the
     * relations this scope was entered through, and applies at any depth.
     * An array operator target is refused (`keyNotPermitted`). Undefined
     * when no wildcard covers the key.
     *
     * @internal
     */
    protected resolveWildcardKey(
        mapped: string,
        input: string,
        raw: string,
        options: { relationTarget?: boolean },
    ) : KeyResolution<P, RECORD> | undefined {
        const match = matchWildcard(this.wildcards, mapped);

        if (!match) {
            return undefined;
        }

        if (!isFreeFormKeyValid(match.key)) {
            return this.fail(KeyResolutionErrorCode.KEY_INVALID, input, undefined, raw);
        }

        if (options.relationTarget) {
            return this.fail(KeyResolutionErrorCode.KEY_NOT_PERMITTED, input, undefined, raw);
        }

        if (this.obligationSink) {
            this.obligationSink.push(...this.relationObligations([]));
        }

        return {
            success: true,
            name: mapped,
            path: [],
            scope: this,
        };
    }

    /**
     * Apply this scope's mapping aliases to `key`. When the first segment
     * (after aliasing) names a key-value relation of this scope, only that
     * segment is aliased: the rest is a literal key of the key-value relation,
     * so an alias of a root field never rewrites a segment of it.
     *
     * @internal
     */
    protected mapKey(key: string) : string {
        const separatorIndex = key.indexOf('.');

        if (separatorIndex !== -1) {
            const head = applyMapping(key.substring(0, separatorIndex), this.mapping);
            const headIndex = head.indexOf('.');

            if (this.isKeyValueRelation(headIndex === -1 ? head : head.substring(0, headIndex))) {
                return `${head}${key.substring(separatorIndex)}`;
            }
        }

        return this.mapHead(key);
    }

    /**
     * Replace the longest leading segment run of `key` that is a mapping
     * alias of this scope. The rest of the key sits below the alias target,
     * in the scope of the relation it names, so this scope's aliases never
     * rewrite it: that scope applies its own.
     */
    protected mapHead(key: string) : string {
        const { mapping } = this;

        if (!mapping) {
            return key;
        }

        const segments = key.split('.');

        for (let index = segments.length; index > 0; index--) {
            const head = segments.slice(0, index).join('.');

            if (hasOwnProperty(mapping, head)) {
                return [mapping[head], ...segments.slice(index)].join('.');
            }
        }

        return key;
    }

    /**
     * Whether `name` is a key-value relation of this scope's record: declared
     * in the root schema's `relations.keyValue`. Only relations of the
     * parameter root can be key-value, so a descended scope answers `false`.
     */
    isKeyValueRelation(name: string) : boolean {
        if (
            this.element ||
            this.keyValue ||
            this.depth > 0 ||
            this.path.length > 0
        ) {
            return false;
        }

        const base = this.resolveBase();

        return !!base && base.relations.isKeyValue(name);
    }

    /**
     * Whether `name` is declared keyed by the schema governing this scope
     * while the scope sits below the parameter root. Only relations of the
     * root record are key-value, so such a relation is neither key-value nor an
     * ordinary relation here: it is refused for every parameter, even when
     * a registered schema is mapped to it, so it never bypasses the gate a
     * key-value relation is served under.
     *
     * @internal
     */
    protected isNestedKeyValueRelation(name: string) : boolean {
        if (
            this.element ||
            this.keyValue ||
            this.isKeyValueRelation(name)
        ) {
            return false;
        }

        const base = this.resolveBase();

        return !!base && base.relations.isKeyValue(name);
    }

    /**
     * Verdict for a leaf that names a key-value relation itself: refused below
     * the parameter root (`pathNotPermitted`, see
     * {@link isNestedKeyValueRelation}), and refused at the root
     * (`keyNotPermitted`) for every parameter but relations: the key-value
     * relation is no column, so a bare `fields=attributes` or
     * `filters[attributes]` would address the whole map around the key
     * gate (a column read the backend cannot serve), and a map of named
     * values has no order to sort by. Its entries are addressed as
     * `attributes.<key>`, the map itself through the relations parameter.
     *
     * @internal
     */
    protected checkKeyValueLeaf(name: string) : KeyResolutionErrorCode | undefined {
        if (this.isNestedKeyValueRelation(name)) {
            return KeyResolutionErrorCode.PATH_NOT_PERMITTED;
        }

        if (
            this.parameter !== Parameter.RELATIONS &&
            this.isKeyValueRelation(name)
        ) {
            return KeyResolutionErrorCode.KEY_NOT_PERMITTED;
        }

        return undefined;
    }

    /**
     * Refuse an array operator (`size`, `elemMatch`, `all`) that targets a
     * key-value relation directly: its entries are a map of named values, not
     * related records, so there is nothing to count or match. Returns
     * `undefined` for any other name.
     *
     * @internal
     */
    protected checkKeyValueTarget(name: string, input: string) : KeyResolutionFailure | undefined {
        if (!this.isKeyValueRelation(name)) {
            return undefined;
        }

        return this.fail(KeyResolutionErrorCode.KEY_NOT_PERMITTED, input, name);
    }

    /**
     * Whether `name` is listed in this filters scope's `arrays` option: a
     * JSON array column, never a relation, even when a registered schema
     * shares its name.
     */
    protected isArrayColumn(name: string) : boolean {
        if (this.parameter !== Parameter.FILTERS) {
            return false;
        }

        const { arrays } = this.schema as FiltersSchema<RECORD>;

        return !!arrays && arrays.includes(name);
    }

    // ---------------------------------------------------------

    protected descendSegment(
        segment: string,
        input: string,
        raw: string = input,
        optional?: boolean,
        gated: boolean = true,
    ) : ResolutionScope<P, RECORD> | KeyResolutionFailure {
        if (this.depth >= MAX_DEPTH) {
            return this.fail(KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE, input, segment, raw);
        }

        // a reserved relation segment is refused like a reserved leaf name
        // (see checkName), before any schema or registry is consulted.
        if (isUnsafeKey(segment)) {
            return this.fail(KeyResolutionErrorCode.KEY_INVALID, input, segment, raw);
        }

        // a key-value scope holds named values, never related records: a mapped
        // dotted key must not descend from it into a registered schema.
        if (this.keyValue || this.isNestedKeyValueRelation(segment)) {
            return this.fail(KeyResolutionErrorCode.PATH_NOT_PERMITTED, input, segment, raw);
        }

        // a fieldset of a key-value relation implies its include, so the decoded
        // includes do not narrow it; the relation policy still applies.
        const keyValue = this.isKeyValueRelation(segment);
        const code = keyValue && this.parameter === Parameter.FIELDS ?
            undefined :
            this.checkSegment(segment);

        if (code) {
            return this.fail(code, input, segment, raw);
        }

        if (keyValue) {
            return this.descendKeyValue(segment, input, raw, gated);
        }

        const base = this.resolveBase();

        let childBase : Schema<RECORD> | undefined;

        if (this.isArrayColumn(segment)) {
            // a declared array column is never a relation.
            childBase = undefined;
        } else if (base) {
            childBase = this.registry.get(base.mapSchema(segment));
        } else {
            // Intentional: a standalone filters/sorts schema with no base
            // schema has no record identity, so there is no relations list
            // to gate against. It descends by registry name, and the hop is
            // permitted unless the scope is strict or the schema's own
            // `relations` option excludes it (checkRelationPolicy).
            childBase = this.registry.get(segment);
        }

        if (
            !childBase &&
            this.parameter !== Parameter.RELATIONS &&
            !this.isUnbound()
        ) {
            // relations semantics differ: child schemas are optional refinements.
            // Unbound scopes (no schema identity) impose no traversal constraints,
            // so both descend into an unbound child scope instead of failing.
            if (optional) {
                // a relation the base schema declares (e.g. via
                // schemaMapping) is still a relation when its target is not
                // registered: an array operator's interior must not
                // reach it outside the permitted list (#1001).
                if (gated && this.isDeclaredRelation(segment)) {
                    const declaredCode = this.checkRelationPolicy(segment);

                    if (declaredCode) {
                        return this.fail(declaredCode, input, segment, raw);
                    }
                }

                return {
                    success: false,
                    code: KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE,
                    input: raw,
                    segment,
                };
            }

            return this.fail(KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE, input, segment, raw);
        }

        // after the lookup, so a segment that is no relation at all keeps
        // answering SCHEMA_UNRESOLVABLE (and an optional descent still gets
        // its bare verdict) instead of reading as a forbidden relation.
        const policyCode = gated ? this.checkRelationPolicy(segment) : undefined;

        if (policyCode) {
            return this.fail(policyCode, input, segment, raw);
        }

        let schema : ParameterSchema<P, RECORD>;

        if (childBase) {
            schema = childBase[this.parameter] as ParameterSchema<P, RECORD>;
        } else {
            schema = buildEmptyParameterSchema<P, RECORD>(this.parameter);
        }

        let relations : IRelations | undefined;

        if (this.relations) {
            relations = this.relations.extract(segment);
        }

        return new ResolutionScope<P, RECORD>({
            registry: this.registry,
            parameter: this.parameter,
            schema,
            rootSchema: this.rootSchema,
            bound: !!childBase,
            base: childBase,
            rootBase: this.rootBase,
            relations,
            segment,
            path: [...this.path, segment],
            obligationSink: this.obligationSink,
            issueCollector: this.issueCollector,
            depth: this.depth + 1,
            throwOnFailure: this.throwOnFailureContext,
            resolutionThrowOnFailure: this.resolutionThrowOnFailureContext,
            strict: this.strictContext,
        });
    }

    /**
     * Enter the key-value relation `segment` of the root record. A sort by a
     * key-value entry is refused (`keyNotPermitted`); otherwise the relation
     * policy applies as to any relation, and the child scope keeps the
     * obligation ledger, the root anchor and the relation path. It carries
     * the effective failure policy of this scope, since the keys belong to
     * this record, not to a related schema; the strict context passes on
     * like on any other descent (a key-value scope consults no allow-list).
     *
     * @internal
     */
    protected descendKeyValue(
        segment: string,
        input: string,
        raw: string,
        gated: boolean,
    ) : ResolutionScope<P, RECORD> | KeyResolutionFailure {
        if (
            this.parameter === Parameter.SORTS ||
            this.parameter === Parameter.SORT
        ) {
            return this.fail(KeyResolutionErrorCode.KEY_NOT_PERMITTED, input, segment, raw);
        }

        const policyCode = gated ? this.checkRelationPolicy(segment) : undefined;

        if (policyCode) {
            return this.fail(policyCode, input, segment, raw);
        }

        return new ResolutionScope<P, RECORD>({
            registry: this.registry,
            parameter: this.parameter,
            schema: buildEmptyParameterSchema<P, RECORD>(this.parameter),
            rootSchema: this.rootSchema,
            bound: true,
            rootBase: this.rootBase,
            relations: this.relations ? this.relations.extract(segment) : undefined,
            segment,
            path: [...this.path, segment],
            obligationSink: this.obligationSink,
            issueCollector: this.issueCollector,
            depth: this.depth + 1,
            throwOnFailure: this.throwOnFailureContext ?? this.schema.throwOnFailure,
            resolutionThrowOnFailure: this.resolutionThrowOnFailureContext,
            strict: this.strictContext,
            keyValue: true,
        });
    }

    /**
     * Record — into {@link obligationSink}, when present — the relation-
     * authorization obligations a resolved leaf `name` implies: every relation on
     * this scope's absolute {@link path}, plus `name` itself when it is a relation
     * an operator targets directly. Invoked from the {@link resolveKey} leaf case,
     * so it fires exactly once per resolved key across every dialect.
     *
     * A whole-prefix read (`attributes`, with `'attributes.*'` allowed) is
     * no relation, even when a schema of the registry carries its name:
     * only the relations it was entered through are recorded.
     */
    protected recordObligations(name: string) : void {
        if (!this.obligationSink) {
            return;
        }

        this.obligationSink.push(...this.relationObligations([]));

        if (!this.isWildcardPrefix(name)) {
            this.obligationSink.push(...this.relationObligationForTerminal(name));
        }
    }

    /**
     * The relation-authorization obligations incurred by traversing a resolved
     * relation path: one {@link PendingKeyValidation} per segment, against the
     * governing record's relations sub-schema. The emitted `schema` is the very
     * `RelationsSchema` instance the relations parser records for the same
     * relation (registry identity), so the query-level pass dedups include-driven
     * and traversal-driven obligations for one relation into a single hook call.
     *
     * `relativeSegments` are canonical (alias-resolved) relation names relative to
     * this scope; they are joined onto this scope's absolute {@link path} so the
     * obligation paths are absolute and prune the dependent keys directly — no
     * per-recursion prefixing. Returns `[]` for an unbound scope (no record
     * identity, nothing to authorize). Obligations against a validator-less
     * relations schema are harmless — the evaluation pass skips them.
     */
    protected relationObligations(relativeSegments: string[]) : PendingKeyValidation[] {
        const segments = [...this.path, ...relativeSegments];

        if (segments.length === 0) {
            return [];
        }

        const output : PendingKeyValidation[] = [];
        let base = this.rootBase;
        const prefix : string[] = [];

        for (const segment of segments) {
            if (!base) {
                break;
            }

            prefix.push(segment);
            output.push({
                key: segment,
                path: prefix.join('.'),
                schema: base.relations,
            });

            base = this.registry.get(base.mapSchema(segment));
        }

        return output;
    }

    /**
     * The obligation for a leaf `name` that is *itself* a relation of this
     * scope's record. For the relations parameter the leaf always is one (an
     * include). For fields/filters/sorts it is one only when it maps to a related
     * schema — an operator applied directly to a relation array
     * (`$size`/`$all`/`$elemMatch`) that the backends join; unlike a dotted path,
     * {@link resolveKey} classifies such a leaf as the terminal `name` (empty
     * `path`), so {@link relationObligations} would miss it. Returns `[]` for a
     * scalar / JSON-array leaf (no join). A pure registry lookup — no relation
     * gating, never throws (so it is safe on every resolved leaf, including
     * scalars, regardless of the failure policy).
     */
    protected relationObligationForTerminal(name: string) : PendingKeyValidation[] {
        const base = this.resolveBase();

        if (!base) {
            // a bare relations sub-schema is its own authorization anchor:
            // there is no record schema to reach its hook through, so the
            // obligation is recorded against the schema the chain started
            // from. Without this a standalone relations parse skips the hook
            // entirely and every relation is admitted; using `schema` rather
            // than `rootSchema` would gate the first hop alone, because a
            // descended scope with no registered child falls back to an
            // empty sub-schema carrying no hook.
            if (this.parameter === Parameter.RELATIONS) {
                return [{
                    key: name,
                    path: [...this.path, name].join('.'),
                    schema: this.rootSchema as RelationsSchema<RECORD>,
                }];
            }

            return [];
        }

        if (
            this.parameter !== Parameter.RELATIONS &&
            (
                this.isArrayColumn(name) ||
                !this.registry.get(base.mapSchema(name))
            )
        ) {
            return [];
        }

        return [{
            key: name,
            path: [...this.path, name].join('.'),
            schema: base.relations,
        }];
    }

    /**
     * Refuse a raw client key with a reserved segment before its alias is
     * resolved: a mapping alias named `constructor` must not turn a reserved
     * client key into an accepted one. The alias-resolved name is checked
     * again by {@link checkName} and {@link descendSegment}.
     */
    protected checkReservedKey(key: string, raw: string) : KeyResolutionFailure | undefined {
        if (!isUnsafeKey(key)) {
            return undefined;
        }

        // the group prefix (`0:`) is no segment of its own.
        const [head] = toIssuePath(key.substring(key.indexOf(':') + 1));

        if (typeof head !== 'undefined' && isReservedPropertyName(head)) {
            return this.fail(KeyResolutionErrorCode.KEY_INVALID, key, head, raw);
        }

        // a deeper reserved segment is refused where it is resolved, by the
        // child scope, so its issue keeps the full path; unless an alias of
        // the whole key would make it disappear first.
        if (!isUnsafeKey(this.mapKey(key))) {
            return this.fail(KeyResolutionErrorCode.KEY_INVALID, key, key, raw);
        }

        return undefined;
    }

    /**
     * Allow-list verdict for a local (alias-resolved) name.
     */
    protected checkName(name: string) : KeyResolutionErrorCode | undefined {
        // a reserved name (`__proto__`, `constructor`, `prototype`) is never a
        // key, whatever the allow-list says: it reaches the prototype instead
        // of an own property once a backend or an in-memory object uses it.
        // isUnsafeKey also sees through a group prefix (`0:__proto__`).
        if (isUnsafeKey(name)) {
            return KeyResolutionErrorCode.KEY_INVALID;
        }

        switch (this.parameter as `${Parameter}`) {
            case Parameter.FIELDS: {
                const schema = this.schema as FieldsSchema<RECORD>;

                if (schema.allowedIsUndefined && schema.defaultIsUndefined) {
                    if (this.strict) {
                        return KeyResolutionErrorCode.KEY_NOT_PERMITTED;
                    }

                    return isPropertyNameValid(name) ?
                        undefined :
                        KeyResolutionErrorCode.KEY_INVALID;
                }

                return schema.isValid(name) ?
                    undefined :
                    KeyResolutionErrorCode.KEY_NOT_PERMITTED;
            }
            case Parameter.FILTERS: {
                const schema = this.schema as FiltersSchema<RECORD>;

                if (schema.allowedIsUndefined) {
                    if (this.strict) {
                        return KeyResolutionErrorCode.KEY_NOT_PERMITTED;
                    }

                    return isPropertyNameValid(name) ?
                        undefined :
                        KeyResolutionErrorCode.KEY_INVALID;
                }

                return schema.allowed.includes(name) ?
                    undefined :
                    KeyResolutionErrorCode.KEY_NOT_PERMITTED;
            }
            case Parameter.SORTS:
            case Parameter.SORT: {
                const schema = this.schema as SortsSchema<RECORD>;

                if (schema.allowedIsUndefined) {
                    if (this.strict) {
                        return KeyResolutionErrorCode.KEY_NOT_PERMITTED;
                    }

                    return isPropertyNameValid(name) ?
                        undefined :
                        KeyResolutionErrorCode.KEY_INVALID;
                }

                return schema.allowed.includes(name) ?
                    undefined :
                    KeyResolutionErrorCode.KEY_NOT_PERMITTED;
            }
            case Parameter.RELATIONS: {
                const schema = this.schema as RelationsSchema<RECORD>;

                if (typeof schema.allowed === 'undefined') {
                    if (this.strict) {
                        return KeyResolutionErrorCode.KEY_NOT_PERMITTED;
                    }

                    return isRelationNameValid(name) ?
                        undefined :
                        KeyResolutionErrorCode.KEY_INVALID;
                }

                return isPathAllowed(name, schema.allowed) ?
                    undefined :
                    KeyResolutionErrorCode.KEY_NOT_PERMITTED;
            }
            case Parameter.GROUPS:
            case Parameter.AGGREGATES:
                // resolved term by term through resolveCallTerm, never by key:
                // refusing here keeps these parameters off the fail-open default.
                return KeyResolutionErrorCode.KEY_NOT_PERMITTED;
            default:
                return undefined;
        }
    }

    /**
     * Schema-policy verdict for traversing the relation `segment` (#1001),
     * read from the schema governing this hop:
     *
     * - filters / sorts: their own `relations` list, falling back to
     *   `relations.allowed`;
     * - fields: `relations.allowed`;
     * - relations, groups, aggregates: governed elsewhere (no verdict).
     *
     * An undeclared list permits the segment unless the scope is strict.
     * An unbound scope describes no record and imposes nothing. The decoded
     * includes are not consulted here: {@link checkSegment} applies an
     * explicitly passed `relations` option on top.
     */
    protected checkRelationPolicy(segment: string) : KeyResolutionErrorCode | undefined {
        if (this.isUnbound()) {
            return undefined;
        }

        let list : string[] | undefined;

        switch (this.parameter as `${Parameter}`) {
            case Parameter.FILTERS:
            case Parameter.SORTS:
            case Parameter.SORT: {
                const schema = this.schema as FiltersSchema<RECORD> | SortsSchema<RECORD>;

                list = schema.relations ?? this.resolveBase()?.relations.allowed;

                break;
            }
            case Parameter.FIELDS:
                list = this.resolveBase()?.relations.allowed;

                break;
            default:
                return undefined;
        }

        if (typeof list === 'undefined') {
            return this.strict ?
                KeyResolutionErrorCode.PATH_NOT_PERMITTED :
                undefined;
        }

        return isPathAllowed(segment, list) ?
            undefined :
            KeyResolutionErrorCode.PATH_NOT_PERMITTED;
    }

    /**
     * Gate a resolved leaf `name` that an array operator (`size`,
     * `elemMatch`, `all`) targets directly. When the leaf is a relation of
     * this scope's record, the operator joins it like a dotted path does, so
     * the same {@link checkRelationPolicy} applies. Only the dialect parser
     * knows the operator, so it calls this for array-operator targets alone:
     * a scalar comparison on a column whose name happens to match a
     * registered schema is never gated here.
     *
     * Returns `undefined` when permitted, otherwise the failure, recorded or
     * thrown under this scope's failure policy like any resolution failure.
     */
    checkRelationTarget(name: string, input: string = name) : KeyResolutionFailure | undefined {
        if (!this.isRelationLeaf(name)) {
            return undefined;
        }

        // the explicit `relations` option narrows a relation target exactly
        // as it narrows a dotted hop into the same relation.
        const code = this.checkSegment(name) ?? this.checkRelationPolicy(name);

        if (!code) {
            return undefined;
        }

        return this.fail(code, input, name);
    }

    /**
     * Whether the leaf `name` is itself a relation of this scope's record
     * (an array operator's target, e.g. `$size` on a relation array). Same
     * registry lookup as {@link relationObligationForTerminal}.
     */
    protected isRelationLeaf(name: string) : boolean {
        if (this.isArrayColumn(name)) {
            return false;
        }

        const base = this.resolveBase();

        if (!base) {
            // a standalone sub-schema has no record identity and descends
            // by registry name ({@link descendSegment}), so it classifies a
            // relation the same way. An unbound scope imposes nothing.
            if (this.isUnbound()) {
                return false;
            }

            return !!this.registry.get(name) ||
                this.isDeclaredRelation(name);
        }

        return !!this.registry.get(base.mapSchema(name)) ||
            this.isDeclaredRelation(name);
    }

    /**
     * Whether the governing base schema declares `name` a relation without
     * the registry having to resolve it: a `schemaMapping` entry, or a
     * listing in `relations.allowed` or in this parameter's own `relations`
     * option. A relation whose target schema is not registered is still a
     * relation, so an array operator on it is gated like any other (#1001).
     * A name declared nowhere and resolvable nowhere is not a relation
     * (e.g. a JSON array column). A standalone sub-schema has no base, so
     * only its own `relations` option declares one.
     */
    protected isDeclaredRelation(name: string) : boolean {
        if (this.isArrayColumn(name)) {
            return false;
        }

        const base = this.resolveBase();

        if (base) {
            if (
                base.hasSchemaMapping(name) ||
                base.relations.isKeyValue(name)
            ) {
                return true;
            }

            if (
                base.relations.allowed &&
                base.relations.allowed.includes(name as never)
            ) {
                return true;
            }
        }

        if (
            this.parameter === Parameter.FILTERS ||
            this.parameter === Parameter.SORTS ||
            this.parameter === Parameter.SORT
        ) {
            const { relations } = this.schema as FiltersSchema<RECORD> | SortsSchema<RECORD>;

            return !!relations && relations.includes(name as never);
        }

        return false;
    }

    /**
     * Permission verdict for entering a relation segment: the relations
     * parameter's own allow-list, or, for every other parameter, the
     * explicitly passed `relations` option (undefined: no narrowing). The
     * schema policy follows in {@link checkRelationPolicy}.
     */
    protected checkSegment(segment: string) : KeyResolutionErrorCode | undefined {
        if (this.parameter === Parameter.RELATIONS) {
            const schema = this.schema as RelationsSchema<RECORD>;

            if (typeof schema.allowed === 'undefined') {
                return this.strict ?
                    KeyResolutionErrorCode.PATH_NOT_PERMITTED :
                    undefined;
            }

            if (!isPathAllowed(segment, schema.allowed)) {
                return KeyResolutionErrorCode.PATH_NOT_PERMITTED;
            }

            return undefined;
        }

        return isPathAllowed(segment, this.relations) ?
            undefined :
            KeyResolutionErrorCode.PATH_NOT_PERMITTED;
    }

    protected resolveBase() : Schema<RECORD> | undefined {
        if (this.base) {
            return this.base;
        }

        if (this.schema.name) {
            return this.registry.get(this.schema.name);
        }

        return undefined;
    }

    /**
     * A scope created without any schema input describes no record
     * and imposes no traversal constraints.
     */
    protected isUnbound() : boolean {
        return !this.bound;
    }

    protected withSegment(segment: string) : ResolutionScope<P, RECORD> {
        return new ResolutionScope<P, RECORD>({
            registry: this.registry,
            parameter: this.parameter,
            schema: this.schema,
            rootSchema: this.rootSchema,
            bound: this.bound,
            base: this.base,
            rootBase: this.rootBase,
            relations: this.relations,
            segment,
            path: this.path,
            obligationSink: this.obligationSink,
            issueCollector: this.issueCollector,
            depth: this.depth,
            throwOnFailure: this.throwOnFailureContext,
            resolutionThrowOnFailure: this.resolutionThrowOnFailureContext,
            strict: this.strictContext,
            element: this.element,
            keyValue: this.keyValue,
        });
    }

    protected fail(
        code: KeyResolutionErrorCode,
        input: string,
        segment?: string,
        raw: string = input,
    ) : KeyResolutionFailure {
        const { throwOnFailure } = this;

        if (throwOnFailure) {
            const failure = KEY_RESOLUTION_FAILURES[code] ??
                KEY_RESOLUTION_FAILURES[KeyResolutionErrorCode.SCHEMA_UNRESOLVABLE];
            const name = segment ?? input;

            const issue : IssueInput = {
                code: failure.code,
                parameter: this.parameter,
                path: segment ? [...this.path, segment] : [...this.path],
                key: raw,
                message: failure.message(name),
            };

            if (this.issueCollector) {
                this.issueCollector.add(issue);
            } else {
                // no trace to finish: a scope built outside a parse still fails
                // where the violation is, exactly as it always did, carrying
                // that position, so a catch can merge it into its own trace.
                throw this.raise(code, name, [
                    buildIssue(issue),
                ]);
            }
        }

        const output : KeyResolutionFailure = {
            success: false,
            code,
            input,
        };

        if (typeof segment !== 'undefined') {
            output.segment = segment;
        }

        return output;
    }

    /**
     * The error one key-resolution verdict fails with, through the parameter's
     * own static factories, so class, `code` and message stay what the
     * fail-fast path has always thrown.
     */
    protected raise(
        code: KeyResolutionErrorCode,
        name: string,
        issues: readonly Issue[] = [],
    ) : ParseError {
        const error = PARAMETER_ERROR_CLASSES[
            this.parameter as `${Parameter}`
        ];

        switch (code) {
            case KeyResolutionErrorCode.KEY_INVALID:
                return error.keyInvalid(name, issues);
            case KeyResolutionErrorCode.KEY_NOT_PERMITTED:
                return error.keyNotPermitted(name, issues);
            case KeyResolutionErrorCode.PATH_NOT_PERMITTED:
                return error.keyPathNotPermitted(name, issues);
            default:
                return error.keyPathInvalid(name, issues);
        }
    }

    protected get mapping() : Record<string, string> | undefined {
        const schema = this.schema as { mapping?: Record<string, string> };

        return schema.mapping;
    }
}

function buildEmptyParameterSchema<
    P extends `${Parameter}`,
    RECORD extends ObjectLiteral = ObjectLiteral,
>(parameter: P) : ParameterSchema<P, RECORD> {
    const SchemaClass = PARAMETER_SCHEMA_CLASSES[parameter as Parameter] as
        new (options: ObjectLiteral) => ParameterSchema<P, RECORD>;

    return new SchemaClass({});
}
