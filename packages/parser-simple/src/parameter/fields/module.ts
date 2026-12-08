/*
 * Copyright (c) 2025.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { arrayToPath } from 'pathtrace';
import {
    BaseParser,
    DEFAULT_ID,
    ErrorCode,
    ErrorMessage,
    Field,
    FieldOperator,
    Fields,
    FieldsParseError,
    Parameter,
    RelationsParseError,
    ResolutionScope,
    SchemaError,
    applyKeySchemaValidation,
    applyKeySchemaValidationAsync,
    hasVisibleFieldBelow,
    isObject,
    isWildcardKey,
    pruneFieldsByRelations,
    stringifyKey,
    toIssuePath,
} from '@rapiq/core';
import type {
    ICondition,
    IField,
    IFields,
    IIssueCollector,
    IRelations,
    ObjectLiteral,
    PendingKeyValidation,
    RelationLedger,
} from '@rapiq/core';
import type { SimpleFieldsParseOptions } from './types';

type FieldsScope<RECORD extends ObjectLiteral> = ResolutionScope<`${Parameter.FIELDS}`, RECORD>;

/**
 * The required columns a projection misses (full paths, in order), those
 * the client must not see, and the hook obligations of the others.
 */
type RequiredPlan = {
    names: string[],
    internal: Set<string>,
    pending: FieldObligation[],
};

/**
 * A key validation obligation of the fields parameter. `implicit` marks a
 * name the schema added to the projection (its `default` or `allowed`
 * expansion) rather than one the client requested; `required` one of its
 * required columns (`fields.required`), which is never part of a level's
 * projection until the parse appends it. `wholePrefix` marks a whole-prefix read (a wildcard prefix, `attributes`):
 * the hook judges its wildcard entry (`attributes.*`), and a condition it
 * answers is the read's name suffix condition (see
 * `takeNameSuffixConditions`).
 */
type FieldObligation = PendingKeyValidation & {
    implicit?: boolean,
    wholePrefix?: boolean,
    required?: boolean,
};

/**
 * The hook argument of the whole-prefix read of `prefix` (`attributes`):
 * the hook judges its wildcard entry (`attributes.*`) once, never the
 * keys the read loads.
 */
function wholePrefixObligation(prefix: string) : Pick<FieldObligation, 'key' | 'wholePrefix'> {
    return { key: `${prefix}.*`, wholePrefix: true };
}

/**
 * Whether the fields schema of `scope` declares an `allowed` or a
 * `default` list: a projection of its own, which a pick of its relation
 * expands to instead of the whole record.
 */
function hasFieldsPolicy(scope: ResolutionScope<`${Parameter.FIELDS}`, any>) : boolean {
    const { schema } = scope;

    return !schema.allowedIsUndefined || !schema.defaultIsUndefined;
}

/**
 * Whether a projection level, given as relation path segments (none for
 * the root), is emitted: the root always, a relation level only when the
 * query includes that relation.
 *
 * @internal
 */
function isEmittedLevel(segments: string[], relations?: IRelations) : boolean {
    if (segments.length === 0) {
        return true;
    }

    const level = JSON.stringify(segments);

    return !!relations?.value.some((relation) => JSON.stringify(toIssuePath(relation.name)) === level);
}

export class SimpleFieldsParser extends BaseParser<SimpleFieldsParseOptions, IFields> {
    parse<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        input: unknown,
        options: SimpleFieldsParseOptions<RECORD> = {},
    ) : IFields {
        const ledger : RelationLedger = [];

        return this.withTrace({ parameter: Parameter.FIELDS }, (issueCollector) => {
            const { output, scope } = this.build(input, options, ledger, issueCollector);

            return pruneFieldsByRelations(output, applyKeySchemaValidation(ledger, options.context, {
                throwOnFailure: scope.relationsThrowOnFailure,
                errors: RelationsParseError,
                issueCollector,
            }));
        });
    }

    override async parseAsync<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        input: unknown,
        options: SimpleFieldsParseOptions<RECORD> = {},
    ) : Promise<IFields> {
        const ledger : RelationLedger = [];

        return this.withTraceAsync({ parameter: Parameter.FIELDS }, async (issueCollector) => {
            const { output, scope } = await this.buildAsync(input, options, ledger, issueCollector);

            return pruneFieldsByRelations(output, await applyKeySchemaValidationAsync(ledger, options.context, {
                throwOnFailure: scope.relationsThrowOnFailure,
                errors: RelationsParseError,
                issueCollector,
            }));
        });
    }

    parseParameter<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        input: unknown,
        options: SimpleFieldsParseOptions<RECORD>,
        ledger: RelationLedger,
        issueCollector?: IIssueCollector,
    ) : IFields {
        // whoever opens a trace raises it: driven by the query orchestrator
        // this records into the enclosing one and decides nothing, driven
        // directly it raises its own, so a violation never degrades into a
        // silent drop. A structural abort takes the same route out.
        return this.withTrace({ parameter: Parameter.FIELDS, driver: issueCollector }, (collector) =>
            this.build(input, options, ledger, collector).output);
    }

    async parseParameterAsync<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        input: unknown,
        options: SimpleFieldsParseOptions<RECORD>,
        ledger: RelationLedger,
        issueCollector?: IIssueCollector,
    ) : Promise<IFields> {
        return this.withTraceAsync({ parameter: Parameter.FIELDS, driver: issueCollector }, async (collector) =>
            (await this.buildAsync(input, options, ledger, collector)).output);
    }

    /**
     * Resolve + leaf-validate into the (leaf-pruned) node, recording the relation
     * obligations it traverses into `ledger` (the scope's obligation sink).
     * Relation authorization stays with the caller: standalone `parse` self-
     * authorizes; the query orchestrator pools the ledger and authorizes once.
     */
    protected build<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        input: unknown,
        options: SimpleFieldsParseOptions<RECORD>,
        ledger: RelationLedger,
        issueCollector: IIssueCollector,
    ) : {
        output: IFields,
        scope: FieldsScope<RECORD>,
    } {
        const scope = this.scopeFor(options, ledger, issueCollector);
        const pending : FieldObligation[] = [];
        const excluded : string[] = [];
        const output = this.parseWithScope(input, scope, pending, excluded);
        const conditions = new Map<string, ICondition>();
        // the required columns the projection misses are judged with its
        // own names: one hook batch per position.
        const judged = this.planRequired(output, [], options);

        pending.push(...judged.pending);

        const rejected = applyKeySchemaValidation(pending, options.context, {
            throwOnFailure: scope.throwOnFailure,
            errors: FieldsParseError,
            conditions,
            issueCollector,
        });

        const nameSuffixConditions = this.takeNameSuffixConditions(pending, conditions);

        let result = this.prune(output, rejected, conditions, nameSuffixConditions);

        const fallback = this.fallback(result, output, rejected, excluded, pending, options, ledger, issueCollector);

        if (fallback) {
            const fallbackConditions = new Map<string, ICondition>();
            const fallbackRejected = applyKeySchemaValidation(fallback.pending, options.context, {
                throwOnFailure: false,
                errors: FieldsParseError,
                conditions: fallbackConditions,
                issueCollector,
            });

            const fallbackNameSuffixConditions = this.takeNameSuffixConditions(fallback.pending, fallbackConditions);

            result = this.prune(fallback.output, fallbackRejected, fallbackConditions, fallbackNameSuffixConditions);
            pending.push(...fallback.pending);
            rejected.push(...fallbackRejected);
        }

        this.refuseEmptied(
            options,
            fallback ? [output, fallback.output] : [output],
            result,
            pending,
            rejected,
            scope.throwOnFailure,
            issueCollector,
        );

        // a fallback may narrow a level the first pass left whole: its
        // required columns are judged on their own, like the fallback's.
        const required = this.planRequired(result, rejected, options, judged);
        const requiredRejected = applyKeySchemaValidation(required.pending, options.context, {
            throwOnFailure: false,
            errors: FieldsParseError,
            conditions,
            issueCollector,
        });

        result = this.appendRequired(result, required, [...rejected, ...requiredRejected], conditions);

        return { output: result, scope };
    }

    protected async buildAsync<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        input: unknown,
        options: SimpleFieldsParseOptions<RECORD>,
        ledger: RelationLedger,
        issueCollector: IIssueCollector,
    ) : Promise<{
        output: IFields,
        scope: FieldsScope<RECORD>,
    }> {
        const scope = this.scopeFor(options, ledger, issueCollector);
        const pending : FieldObligation[] = [];
        const excluded : string[] = [];
        const output = this.parseWithScope(input, scope, pending, excluded);
        const conditions = new Map<string, ICondition>();
        const judged = this.planRequired(output, [], options);

        pending.push(...judged.pending);

        const rejected = await applyKeySchemaValidationAsync(pending, options.context, {
            throwOnFailure: scope.throwOnFailure,
            errors: FieldsParseError,
            conditions,
            issueCollector,
        });

        const nameSuffixConditions = this.takeNameSuffixConditions(pending, conditions);

        let result = this.prune(output, rejected, conditions, nameSuffixConditions);

        const fallback = this.fallback(result, output, rejected, excluded, pending, options, ledger, issueCollector);

        if (fallback) {
            const fallbackConditions = new Map<string, ICondition>();
            const fallbackRejected = await applyKeySchemaValidationAsync(fallback.pending, options.context, {
                throwOnFailure: false,
                errors: FieldsParseError,
                conditions: fallbackConditions,
                issueCollector,
            });

            const fallbackNameSuffixConditions = this.takeNameSuffixConditions(fallback.pending, fallbackConditions);

            result = this.prune(fallback.output, fallbackRejected, fallbackConditions, fallbackNameSuffixConditions);
            pending.push(...fallback.pending);
            rejected.push(...fallbackRejected);
        }

        this.refuseEmptied(
            options,
            fallback ? [output, fallback.output] : [output],
            result,
            pending,
            rejected,
            scope.throwOnFailure,
            issueCollector,
        );

        const required = this.planRequired(result, rejected, options, judged);
        const requiredRejected = await applyKeySchemaValidationAsync(required.pending, options.context, {
            throwOnFailure: false,
            errors: FieldsParseError,
            conditions,
            issueCollector,
        });

        result = this.appendRequired(result, required, [...rejected, ...requiredRejected], conditions);

        return { output: result, scope };
    }

    /**
     * The required columns (`fields.required`) missing from a projection
     * level the projection narrows: the root, or a relation the query
     * includes, holding a field the client sees at or below it (a column,
     * a key below a wildcard prefix, a field of a deeper relation). Every
     * backend narrows such a level to its fields; a level holding none is
     * read whole, the required columns included, and is left alone. A
     * column the allow-list leaves out (judged on its own name, never
     * through an alias), or one a hook denied when the client asked for
     * it, is internal; every other one is judged by the hooks like an
     * implicit name, silently, whatever the failure policy (`pending`):
     * the client never asked for it. A name `judged` holds already has its
     * verdict and gets no second obligation.
     *
     * A required name the definition checks would refuse (a relation, a
     * wildcard name or a `mapping` alias of its level, set on the
     * sub-schema after the schema was defined) throws a `SchemaError`:
     * appended, it would hydrate a relation whole or show another column.
     *
     * @internal
     */
    protected planRequired<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        fields: IFields,
        rejected: string[],
        options: SimpleFieldsParseOptions<RECORD>,
        judged?: RequiredPlan,
    ) : RequiredPlan {
        const plan : RequiredPlan = {
            names: [],
            internal: new Set(),
            pending: [],
        };

        // a silent probe: the names are server-authored.
        const probe = ResolutionScope.for(this.registry, Parameter.FIELDS, options.schema, {
            throwOnFailure: false,
            strict: options.strict,
            obligationSink: [],
        });

        const levels : string[][] = [
            [],
            ...(options.relations?.value ?? []).map((relation) => toIssuePath(relation.name)),
        ];
        const present = new Set(fields.value.map((field) => field.name));
        const judgedPaths = new Set((judged?.pending ?? []).map((entry) => entry.path));

        for (const segments of levels) {
            if (!hasVisibleFieldBelow(fields, segments)) {
                continue;
            }

            const level = this.lookupLevel(probe, segments);

            if (!level) {
                continue;
            }

            const { schema } = level;

            for (const name of schema.required) {
                const path = arrayToPath([...segments, name]);

                if (present.has(path)) {
                    continue;
                }

                present.add(path);

                if (
                    level.isDeclaredRelation(name) ||
                    level.isWildcardName(name) ||
                    (!!schema.mapping && Object.hasOwn(schema.mapping, name))
                ) {
                    throw SchemaError.fieldRequiredInvalid(name, 'it is a relation, a wildcard name or a mapping alias of its schema');
                }

                plan.names.push(path);

                // the allow-list verdict on the column's own name: an
                // undeclared list admits it unless the scope is strict.
                const permitted = schema.allowedIsUndefined && schema.defaultIsUndefined ?
                    !level.strict :
                    schema.isValid(name);

                if (!permitted || rejected.includes(path)) {
                    plan.internal.add(path);

                    continue;
                }

                if (judgedPaths.has(path)) {
                    continue;
                }

                plan.pending.push({
                    ...this.implicitObligationTarget(probe, path),
                    path,
                    throwOnFailure: false,
                    implicit: true,
                    required: true,
                });
            }
        }

        return plan;
    }

    /**
     * The scope of the projection level `segments`, canonical relation
     * path segments below `scope`, walked without alias resolution
     * (`lookupRelation`: a canonical relation name may be another
     * relation's alias); `undefined` when a segment binds no registered
     * schema.
     *
     * @internal
     */
    protected lookupLevel<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        scope: FieldsScope<RECORD>,
        segments: string[],
    ) : FieldsScope<RECORD> | undefined {
        let output = scope;

        for (const segment of segments) {
            const child = output.lookupRelation(segment);

            if (!child) {
                return undefined;
            }

            output = child;
        }

        return output;
    }

    /**
     * Append the planned required columns: internal when the plan or a hook
     * denied one, with the condition a hook answered, plain otherwise.
     *
     * @internal
     */
    protected appendRequired(
        fields: IFields,
        plan: RequiredPlan,
        rejected: string[],
        conditions: Map<string, ICondition>,
    ) : IFields {
        return new Fields([
            ...fields.value,
            ...plan.names.map((name) => new Field(
                name,
                undefined,
                conditions.get(name),
                undefined,
                plan.internal.has(name) || rejected.includes(name),
            )),
        ]);
    }

    /**
     * A condition the hook answers for the wildcard entry of a whole-prefix
     * read (`attributes.*`) is the read's name suffix condition
     * (`IField.nameSuffixCondition`): it hides the keys below the prefix that fail it,
     * not the field's value on some rows. It is taken out of `conditions`
     * and answered by path. The read stays projected; the consumer's
     * post-fetch pass (`applyFieldConditions` of `@rapiq/adapter-memory`)
     * hides the failing keys, whatever the backend loaded.
     *
     * @internal
     */
    protected takeNameSuffixConditions(
        pending: FieldObligation[],
        conditions: Map<string, ICondition>,
    ) : Map<string, ICondition> {
        const output = new Map<string, ICondition>();

        for (const entry of pending) {
            const condition = entry.wholePrefix ? conditions.get(entry.path) : undefined;

            if (!condition) {
                continue;
            }

            conditions.delete(entry.path);
            output.set(entry.path, condition);
        }

        return output;
    }

    /**
     * Every backend reads an empty fields node as "project everything", so a
     * validation pass that empties a client-narrowed projection would WIDEN
     * it to every column, including the rejected ones. Fall back to the
     * projection an input-less parse yields (defaults, or the allow-list
     * expansion), mirroring how an allow-list rejection already behaves and
     * the filters parser's defaults fallback. The rejected names are
     * subtracted from the fallback: unlike an allow-list failure, a validate
     * hook can deny a field the allow-list expansion would re-materialize,
     * and a denial must never resurrect, and neither may a name the client
     * excluded (`excluded`, the full paths of its `-` modifiers): the
     * re-derivation reads no input, so it would expand an excluded name
     * back. Every other name of the
     * re-derivation is implicit, so it is returned with its pending hook
     * obligations (silent ones, see `parseWithScope`) for the caller to
     * evaluate; nothing resolves client input, so no relation obligation
     * is recorded.
     *
     * Only a client narrowing falls back. A projection that held no name the
     * client requested (no `fields` input, or only `-` modifiers) is already
     * the input-less one: re-deriving it would ignore the client's excludes
     * and hand back a name it excluded. Returns `undefined` when no fallback
     * applies; `refuseEmptied` then decides about an emptied projection.
     *
     * @internal
     */
    protected fallback<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        pruned: IFields,
        parsed: IFields,
        rejected: string[],
        excluded: string[],
        pending: FieldObligation[],
        options: SimpleFieldsParseOptions<RECORD>,
        ledger: RelationLedger,
        issueCollector?: IIssueCollector,
    ) : { output: IFields, pending: FieldObligation[] } | undefined {
        if (pruned.value.length > 0 || parsed.value.length === 0) {
            return undefined;
        }

        const requested = pending.some((entry) => !entry.implicit);

        if (!requested) {
            return undefined;
        }

        const fallbackPending : FieldObligation[] = [];
        const output = this.parseWithScope(undefined, this.scopeFor(options, ledger, issueCollector), fallbackPending);

        const dropped = new Set([...rejected, ...excluded]);

        return {
            output: new Fields(output.value.filter(
                (field) => !dropped.has(field.name),
            )),
            pending: fallbackPending.filter((entry) => !dropped.has(entry.path)),
        };
    }

    /**
     * Fail closed when the hooks leave nothing of a projection level (the
     * root, or one relation path) that held a field before validation. An
     * empty level reads as "every column" to every backend (an include
     * without a fieldset hydrates whole), so it would return the very names
     * the hooks denied. There is no node for "no column", so the parse is
     * refused instead (#1017): each silently dropped name of an emptied level
     * is recorded as `KEY_VALIDATE_REJECTED`, whatever the failure policy.
     * A name the scope already reported is not recorded twice.
     *
     * Only an emitted level is refused: the root, or a relation the query
     * includes. A relation level the query does not include hydrates
     * nothing once its fields are gone, so emptying it widens nothing
     * (the same rule `refillSelfEmptied` follows).
     *
     * @internal
     */
    protected refuseEmptied<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        options: SimpleFieldsParseOptions<RECORD>,
        before: IFields[],
        after: IFields,
        pending: FieldObligation[],
        rejected: string[],
        throwOnFailure: boolean,
        issueCollector: IIssueCollector,
    ) : void {
        const { relations } = options;
        // a silent probe: the names were resolved already, so the walk
        // neither records a relation obligation nor reports a failure.
        const probe = ResolutionScope.for(this.registry, Parameter.FIELDS, options.schema, {
            throwOnFailure: false,
            obligationSink: [],
        });
        const levelOf = (name: string) => JSON.stringify(this.levelOf(probe, name));
        const remaining = new Set(after.value.map((field) => levelOf(field.name)));
        const emptied = new Set<string>();

        for (const fields of before) {
            for (const field of fields.value) {
                const segments = this.levelOf(probe, field.name);
                const level = JSON.stringify(segments);

                if (!remaining.has(level) && isEmittedLevel(segments, relations)) {
                    emptied.add(level);
                }
            }
        }

        if (emptied.size === 0) {
            return;
        }

        const recorded = new Set<string>();

        for (const entry of pending) {
            if (
                entry.required ||
                recorded.has(entry.path) ||
                !rejected.includes(entry.path) ||
                !emptied.has(levelOf(entry.path))
            ) {
                continue;
            }

            recorded.add(entry.path);

            const reported = !entry.implicit && (entry.throwOnFailure ?? throwOnFailure);

            if (reported) {
                continue;
            }

            issueCollector.add({
                code: ErrorCode.KEY_VALIDATE_REJECTED,
                parameter: Parameter.FIELDS,
                path: toIssuePath(entry.path),
                message: ErrorMessage.keyValidateRejected(entry.path),
            });
        }
    }

    protected scopeFor<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        options: SimpleFieldsParseOptions<RECORD>,
        ledger: RelationLedger,
        issueCollector?: IIssueCollector,
    ) : FieldsScope<RECORD> {
        return ResolutionScope.for(this.registry, Parameter.FIELDS, options.schema, {
            relations: options.relations,
            throwOnFailure: options.throwOnFailure,
            strict: options.strict,
            obligationSink: ledger,
            issueCollector,
        });
    }

    /**
     * The hook that judges an implicit (schema-expanded) field `name` of
     * the level `scope` governs, and the key it is judged under. A dotted
     * name (`items.secret` in a root `default`) is a field of the related
     * record, so the related schema's hook judges its leaf, under the
     * relation path, exactly as it judges `fields[items]=secret`. The
     * relation path ends where the rest is a wildcard name of the schema
     * reached: a key below its prefix (`user.attributes.department` is
     * judged as `attributes.department`), or the prefix itself, a
     * whole-prefix read judged under its wildcard entry
     * (`user.attributes` as `attributes.*`). The walk runs on a silent
     * probe of the scope: the name is server-authored, so it neither
     * records a relation obligation nor reports a failure. A relation the
     * probe cannot resolve to a registered schema leaves the name with
     * the hook of `scope`.
     *
     * @internal
     */
    protected implicitObligationTarget<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        scope: FieldsScope<RECORD>,
        name: string,
    ) : Pick<FieldObligation, 'key' | 'schema' | 'wholePrefix'> {
        const segments = toIssuePath(name);

        if (scope.isParameterWildcardPrefix(name)) {
            return { ...wholePrefixObligation(name), schema: scope.schema };
        }

        if (
            segments.length === 1 ||
            scope.isWildcardName(name)
        ) {
            return { key: name, schema: scope.schema };
        }

        let target = ResolutionScope.for(this.registry, Parameter.FIELDS, scope.schema, {
            throwOnFailure: false,
            obligationSink: [],
        });
        let offset = 0;

        do {
            // a canonical name: walked without alias resolution
            const child = target.lookupRelation(segments[offset] as string);

            if (!child || !child.schema.name) {
                return { key: name, schema: scope.schema };
            }

            target = child;
            offset++;
        } while (
            offset < segments.length - 1 &&
            !target.isWildcardName(arrayToPath(segments.slice(offset)))
        );

        const key = arrayToPath(segments.slice(offset));

        if (target.isParameterWildcardPrefix(key)) {
            return { ...wholePrefixObligation(key), schema: target.schema };
        }

        return { key, schema: target.schema };
    }

    /**
     * The projection level the canonical field `name` of `scope` belongs
     * to: its relation path segments (none for the root). The walk stops
     * at the leaf, or where the rest is a wildcard name of the schema
     * reached: a key below a wildcard prefix (`items.attributes.app.theme`)
     * and a whole-prefix read (`items.attributes`) sit on the level of the
     * schema declaring the prefix (`items`), not below their last dot.
     *
     * @internal
     */
    protected levelOf<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        scope: FieldsScope<RECORD>,
        name: string,
    ) : string[] {
        const segments = toIssuePath(name);
        let target = scope;
        let offset = 0;

        while (
            offset < segments.length - 1 &&
            !target.isWildcardName(arrayToPath(segments.slice(offset)))
        ) {
            // a canonical name: walked without alias resolution
            const child = target.lookupRelation(segments[offset] as string);

            if (!child) {
                break;
            }

            target = child;
            offset++;
        }

        return segments.slice(0, offset);
    }

    /**
     * Drop the rejected fields and attach the condition a hook answered
     * for a field, and the name suffix condition it answered for a
     * whole-prefix read. Such a field stays projected: its condition only
     * hides its value on the rows failing it, and is applied after the
     * fetch (`@rapiq/adapter-memory` honours it while projecting); a name
     * suffix condition only hides the keys below the prefix that fail it.
     */
    protected prune(
        fields: IFields,
        rejected: string[],
        conditions: Map<string, ICondition>,
        nameSuffixConditions: Map<string, ICondition> = new Map(),
    ) : IFields {
        if (rejected.length === 0 && conditions.size === 0 && nameSuffixConditions.size === 0) {
            return fields;
        }

        return new Fields(fields.value
            .filter((field) => !rejected.includes(field.name))
            .map((field) => {
                const condition = conditions.get(field.name);
                const nameSuffixCondition = nameSuffixConditions.get(field.name);

                if (!condition && !nameSuffixCondition) {
                    return field;
                }

                return new Field(
                    field.name,
                    field.operator,
                    condition ?? field.condition,
                    nameSuffixCondition ?? field.nameSuffixCondition,
                    field.internal,
                );
            }));
    }

    protected parseWithScope<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        input: unknown,
        scope: ResolutionScope<`${Parameter.FIELDS}`, RECORD>,
        pending: FieldObligation[],
        excluded: string[] = [],
        emitted = true,
    ) : IFields {
        const { schema } = scope;

        const normalized = this.normalize(input, scope);

        if (schema.name) {
            const named = normalized[schema.name];

            if (named) {
                normalized[DEFAULT_ID] = named;
                delete normalized[schema.name];
            }
        }

        const data = normalized[DEFAULT_ID] || [];

        delete normalized[DEFAULT_ID];

        const fields = new Fields();
        const levelExcluded : string[] = [];
        // the relations the client names whole, canonical name to the
        // client's own key: the group descends through the key, which maps
        // to the canonical name once (a chained alias would map twice).
        const picks = new Map<string, string>();

        if (data.length > 0) {
            for (const datum of data) {
                const { operator, value } = this.splitOperator(datum);

                const resolved = scope.resolveKey(value);

                if (!resolved.success) {
                    continue;
                }

                if (resolved.path.length > 0) {
                    // a mapping alias expanded to a relation field —
                    // requeue it under its canonical group so the child
                    // schema semantics apply (like direct dotted input).
                    const group = resolved.path.join('.');
                    const list = normalized[group] ?? [];

                    normalized[group] = list;
                    list.push(`${operator ?? ''}${resolved.name}`);

                    continue;
                }

                if (
                    operator !== FieldOperator.EXCLUDE &&
                    !scope.isWildcardName(resolved.name) &&
                    scope.isDeclaredRelation(resolved.name)
                ) {
                    // a relation named whole projects the related schema's
                    // input-less projection, as its group would (#1075):
                    // the related schema's policy governs the columns, the
                    // relations hook the traversal.
                    if (scope.lookupRelation(resolved.name)) {
                        normalized[value] = normalized[value] ?? [];
                        picks.set(resolved.name, value);

                        continue;
                    }

                    // a relation the includes or the relation policy leave
                    // out is refused like a key below it; one without a
                    // registered schema stays a bare pick.
                    if (scope.checkRelationTarget(resolved.name)) {
                        continue;
                    }
                }

                fields.value.push(new Field(resolved.name, operator));

                if (operator === FieldOperator.EXCLUDE) {
                    excluded.push(resolved.name);
                    levelExcluded.push(resolved.name);
                }

                // an excluded field never reaches the output — validating its
                // read access would be backwards (and could throw). The relations
                // it traverses are still authorized: the scope records them on
                // resolveKey above (the adapters auto-join any dotted field).
                if (operator !== FieldOperator.EXCLUDE) {
                    pending.push({
                        key: resolved.name,
                        path: resolved.name,
                        schema: resolved.scope.schema,
                        // the governing scope's own policy, so a child schema's
                        // throwOnFailure applies to its validate rejections just
                        // as it already does to its allow-list failures.
                        throwOnFailure: resolved.scope.throwOnFailure,
                        // a whole-prefix read names no key: the hook judges
                        // its wildcard entry instead.
                        ...(scope.isParameterWildcardPrefix(resolved.name) ? wholePrefixObligation(resolved.name) : {}),
                    });
                }
            }
        }

        // an exclusion of the relation (`user,-user`) takes its pick back.
        for (const name of levelExcluded) {
            const key = picks.get(name);

            if (typeof key === 'undefined') {
                continue;
            }

            picks.delete(name);

            if ((normalized[key] ?? []).length === 0) {
                delete normalized[key];
            }
        }

        const output = fields.execute({
            default: schema.default,
            allowed: schema.allowed,
        });

        if (emitted) {
            this.refillSelfEmptied(output, schema.default, schema.allowed, levelExcluded, scope);
        }

        const requestedNames = new Set(fields.value.map((field) => field.name));
        const left : string[] = [];

        // the `default` / `allowed` expansion projects the columns of its
        // level: a relation it lists would hydrate whole, past the related
        // schema's fields policy, or past the includes, so it is left out
        // (#1075). An include hydrates it with its own projection. A
        // relation whose schema declares no fields policy, or none is
        // registered for, stays a bare pick when the includes admit it.
        for (let i = output.value.length - 1; i >= 0; i--) {
            const field = output.value[i] as IField;

            if (
                field.operator !== FieldOperator.EXCLUDE &&
                !requestedNames.has(field.name) &&
                !scope.isWildcardName(field.name) &&
                scope.isDeclaredRelation(field.name)
            ) {
                const relation = scope.lookupRelation(field.name);
                const admitted = relation ?
                    !hasFieldsPolicy(relation) :
                    !scope.relations;

                if (!admitted) {
                    output.value.splice(i, 1);
                    left.push(field.name);
                }
            }
        }

        // an emitted level the expansion projected relations only for is
        // left without a key of its own, which every backend reads as
        // "every column": fail closed, whatever the failure policy.
        const keepsOwnKey = output.value.some(
            (field) => field.operator !== FieldOperator.EXCLUDE && toIssuePath(field.name).length === 1,
        );

        if (emitted && left.length > 0 && !keepsOwnKey) {
            for (const name of left) {
                const path = arrayToPath([...scope.path, name]);

                scope.refuse({
                    code: ErrorCode.KEY_VALIDATE_REJECTED,
                    message: ErrorMessage.keyRelationLevelEmpty(path),
                    path: toIssuePath(path),
                    key: name,
                    throwOnFailure: true,
                });
            }
        }

        // the schema expands `default` (or `allowed`) into the projection when
        // the client names nothing or only `+`/`-` modifiers. Those names reach
        // the response too, so the hooks judge them as well (#1017). The client
        // never asked for them, so a rejection drops the name silently instead
        // of failing the request, whatever the scope's failure policy.
        const requested = new Set(pending.map((entry) => entry.path));

        for (const field of output.value) {
            if (requested.has(field.name) || field.operator === FieldOperator.EXCLUDE) {
                continue;
            }

            pending.push({
                ...this.implicitObligationTarget(scope, field.name),
                path: field.name,
                throwOnFailure: false,
                implicit: true,
            });
        }

        const keys = Object.keys(normalized);
        // the relation groups the client named, as opposed to the includes
        // appended below: only a client group is a traversal of its own.
        const named = new Set(keys.map((key) => key.split('.')[0] as string));

        if (scope.relations) {
            for (const relation of scope.relations.value) {
                const index = keys.indexOf(relation.name);

                if (index === -1) {
                    keys.push(relation.name);
                    normalized[relation.name] = [];
                }
            }
        }

        // keyed by a client-controlled group: no prototype, so an
        // inherited member can never be mistaken for an existing group
        const grouped : Record<string, Record<string, any>> = Object.create(null);

        for (const key of keys) {
            let group : string;
            let relation : string;

            const index = key.indexOf('.');

            if (index === -1) {
                group = key;
                relation = DEFAULT_ID;
            } else {
                group = key.substring(0, index);
                relation = key.substring(index + 1);
            }

            const groupRecord = grouped[group] ?? Object.create(null);

            grouped[group] = groupRecord;
            groupRecord[relation] = normalized[key];
        }

        const groupedKeys = Object.keys(grouped);
        const pickKeys = new Set(picks.values());

        for (const key of groupedKeys) {
            const child = scope.descend(key);

            if (!(child instanceof ResolutionScope)) {
                continue;
            }

            // the group projects the related schema's implicit names even
            // when none of its own names resolves, and they auto-join the
            // relation: a client group is a traversal the relations hook
            // judges. An include the group meets (a default one too) is
            // judged with it, as a filter traversing it would be.
            if (named.has(key)) {
                child.recordTraversal();
            }

            const childPending : FieldObligation[] = [];
            const childExcluded : string[] = [];
            // only an included relation hydrates its level: a level of a
            // relation the query does not include projects nothing once
            // the client excluded every name of it.
            // a multi-hop alias (`recent` mapped to `items.details`) enters
            // through a dotted segment: compare it segment by segment.
            const included = isEmittedLevel(toIssuePath(child.segment as string), scope.relations);
            const relationOutput = this.parseWithScope(grouped[key], child, childPending, childExcluded, included);

            excluded.push(...childExcluded.map((name) => `${child.segment}.${name}`));

            // a related schema without a fields policy projects nothing
            // without input: the pick stays a pick of the whole relation.
            if (pickKeys.has(key) && !hasFieldsPolicy(child)) {
                output.value.push(new Field(key));
            }

            output.value.push(...relationOutput.value.map(
                (element) => new Field(`${child.segment}.${element.name}`, element.operator),
            ));

            for (const entry of childPending) {
                pending.push({
                    ...entry,
                    path: `${child.segment}.${entry.path}`,
                });
            }
        }

        // an all-denied schema (`allowed: []` and `default: []`) contributes
        // nothing below it, relation sub-trees and their defaults included: an
        // empty projection is the whole subtree, and the includes decide what
        // hydrates. Every client key, nested ones included, was still resolved
        // and validated above, so a throwing policy reports each of them
        // rather than short-circuiting silently.
        if (schema.allDenied) {
            return new Fields();
        }

        // alias groups and the relations sub-tree may materialize
        // the same canonical field twice: keep the first occurrence.
        const seen = new Set<string>();
        const unique = output.value.filter((element) => {
            if (seen.has(element.name)) {
                return false;
            }

            seen.add(element.name);

            return true;
        });

        return new Fields(unique);
    }

    /**
     * Every backend reads a level without a column of its own as "project
     * everything", so a client input that leaves an emitted level (the root,
     * or an included relation) without a direct name on its own (`id,-id`,
     * or a `-` on every direct name the level would project, a descendant
     * name such as `details.name` left over or not) would widen it to every
     * column, the names a hook denies included. Refill the level with its
     * input-less projection (the `default`, or the `allowed` expansion) minus
     * the names the client excluded; the caller judges them by the hooks like
     * any implicit name. When the excludes leave no direct name, the parse
     * fails closed with `KEY_VALIDATE_REJECTED` for the excluded names,
     * whatever the failure policy, as for a level the hooks empty. A level
     * whose schema projects no direct name without input keeps its
     * projection: there is nothing to fall back to.
     *
     * @internal
     */
    protected refillSelfEmptied<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        output: IFields,
        defaults: string[],
        allowed: string[],
        excluded: string[],
        scope: FieldsScope<RECORD>,
    ) : void {
        // a key below a wildcard prefix (`attributes.department`) is one
        // key of this level, however many dots it holds.
        const isDirect = (name: string) => toIssuePath(name).length === 1 ||
            scope.isWildcardName(name);

        const projectsDirect = output.value.some((field) => isDirect(field.name));

        if (excluded.length === 0 || projectsDirect) {
            return;
        }

        const projection = (defaults.length > 0 ? defaults : allowed)
            .filter((name) => !isWildcardKey(name));
        const direct = projection.filter(isDirect);

        if (direct.length === 0) {
            return;
        }

        const present = new Set(output.value.map((field) => field.name));
        const names = projection.filter((name) => !excluded.includes(name) && !present.has(name));

        const refillsDirect = names.some(isDirect);

        if (refillsDirect) {
            output.value.push(...names.map((name) => new Field(name)));

            return;
        }

        for (const name of direct) {
            const path = arrayToPath([...scope.path, name]);

            scope.refuse({
                code: ErrorCode.KEY_VALIDATE_REJECTED,
                message: ErrorMessage.keyExcludedLevelEmpty(path),
                path: toIssuePath(path),
                key: name,
                throwOnFailure: true,
            });
        }
    }

    /**
     * Split a leading include (`+`) or exclude (`-`) operator off a raw
     * field value.
     *
     * @internal
     */
    protected splitOperator(input: string) : { operator?: FieldOperator, value: string } {
        const character = input.substring(0, 1);

        if (
            character === FieldOperator.INCLUDE ||
            character === FieldOperator.EXCLUDE
        ) {
            return { operator: character, value: input.substring(1) };
        }

        return { value: input };
    }

    /**
     * Normalize the input into names grouped by their relation path
     * (`{ [DEFAULT_ID]: ['id'], 'realm': ['name'] }`). A key below a
     * wildcard prefix of `scope` (`attributes.app.theme`, or the group
     * `fields[attributes]=app.theme`) is classified before the grouping:
     * it is a key of this level, so it joins the own names whole, with its
     * operator, instead of being grouped by its dotted path. Only the own
     * names of `scope` (`level.own`) are classified; a group of another
     * relation is classified once its own scope normalizes it.
     */
    protected normalize<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        input: unknown,
        scope: ResolutionScope<`${Parameter.FIELDS}`, RECORD>,
        path: string[] = [...scope.path],
        level: { own?: boolean, wildcard?: string } = { own: true },
    ) : Record<string, string[]> {
        if (this.isTupleInput(input)) {
            return this.normalize({
                [DEFAULT_ID]: input[0],
                ...input[1],
            }, scope, path, level);
        }

        if (
            typeof input === 'string' ||
            Array.isArray(input)
        ) {
            let temp : unknown[];

            if (typeof input === 'string') {
                temp = input.split(',');
            } else {
                // a string element is a list as well: qs keeps
                // `fields=id,name&fields[user]=locale` as
                // `['id,name', { user: 'locale' }]`, and no key holds a comma.
                temp = input.flatMap((element) => (typeof element === 'string' ? element.split(',') : [element]));
            }

            const output : Record<string, string[]> = Object.create(null);

            for (const element of temp) {
                // an object entry narrows its relations exactly as the
                // object-only form does.
                if (isObject(element)) {
                    for (const [key, value] of Object.entries(this.normalize(element, scope, path, level))) {
                        this.append(output, key, value);
                    }

                    continue;
                }

                if (typeof element !== 'string') {
                    scope.refuse({
                        code: ErrorCode.INPUT_INVALID,
                        message: ErrorMessage.inputInvalid(),
                        path,
                        input: element,
                    });

                    continue;
                }

                if (level.wildcard) {
                    const { operator, value } = this.splitOperator(element);

                    this.append(output, DEFAULT_ID, [`${operator ?? ''}${stringifyKey({ path: level.wildcard, name: value })}`]);

                    continue;
                }

                if (level.own && scope.isWildcardPath(this.splitOperator(element).value)) {
                    this.append(output, DEFAULT_ID, [element]);

                    continue;
                }

                for (const [key, value] of Object.entries(this.groupArrayByKeyPath([element]))) {
                    this.append(output, key, value);
                }
            }

            return output;
        }

        if (isObject(input)) {
            const output : Record<string, string[]> = Object.create(null);

            const keys = Object.keys(input);

            for (const key of keys) {
                let next : { own?: boolean, wildcard?: string };

                if (level.wildcard) {
                    next = { wildcard: stringifyKey({ path: level.wildcard, name: key }) };
                } else if (key === DEFAULT_ID) {
                    next = level;
                } else if (level.own && scope.isWildcardPath(key)) {
                    next = { wildcard: key };
                } else {
                    next = {};
                }

                const temp = this.normalize(input[key], scope, [...path, ...toIssuePath(key)], next);

                for (const [tempKey, value] of Object.entries(temp)) {
                    let nextKey : string;

                    if (tempKey === DEFAULT_ID) {
                        nextKey = next.wildcard ? DEFAULT_ID : key;
                    } else {
                        nextKey = `${key}.${tempKey}`;
                    }

                    this.append(output, nextKey, value);
                }
            }

            return output;
        }

        if (input === undefined || input === null || input === '') {
            return {};
        }

        scope.refuse({
            code: ErrorCode.INPUT_INVALID,
            message: ErrorMessage.inputInvalid(),
            path,
            input,
        });

        return {};
    }

    /**
     * Append `values` to the group `key` of `output`.
     *
     * @internal
     */
    protected append(output: Record<string, string[]>, key: string, values: string[]) : void {
        const list = output[key] ?? [];

        output[key] = list;
        list.push(...values);
    }

    protected isTupleInput(input: unknown) : input is [string[], Record<string, any>] {
        if (!Array.isArray(input) || input.length !== 2) {
            return false;
        }

        return Array.isArray(input[0]) && isObject(input[1]);
    }
}
