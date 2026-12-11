/*
 * Copyright (c) 2021-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { arrayToPath } from 'pathtrace';
import {
    BaseParser,
    DEFAULT_ID,
    ErrorCode,
    ErrorMessage,
    Filter,
    FilterCompoundOperator,
    Filters,
    FiltersResiduals,
    MAX_TRAVERSAL_DEPTH,
    Parameter,
    ParseError,
    RelationsParseError,
    ResolutionScope,
    applyFiltersIndexPolicy,
    applyFiltersSchemaValidation,
    applyFiltersSchemaValidationAsync,
    applyKeySchemaValidation,
    applyKeySchemaValidationAsync,
    buildFiltersDefaults,
    isObject,
    parseKey,
    pruneFiltersByRelations,
    readsFilterValueAsText,
    stringifyKey,
    toIssuePath,
} from '@rapiq/core';

import type {
    FilterFieldOperator,
    FiltersParseOptions,
    FiltersSchema,
    ICondition,
    IFilter,
    IFilters,
    IIssueCollector,
    ObjectLiteral,
    RelationLedger,

    TempType,
} from '@rapiq/core';

import type { SimpleFiltersParserInput } from './types';
import { decodeFilterWireValue } from './wire';

type FiltersScope<RECORD extends ObjectLiteral> = ResolutionScope<`${Parameter.FILTERS}`, RECORD>;

export class SimpleFiltersParser extends BaseParser<
    FiltersParseOptions,
    IFilters
> {
    parse<RECORD extends ObjectLiteral = ObjectLiteral>(
        input: unknown,
        options: FiltersParseOptions<RECORD> = {},
    ) : IFilters {
        const ledger : RelationLedger = [];
        const residuals = new FiltersResiduals();

        return this.withTrace({ parameter: Parameter.FILTERS }, (issueCollector) => {
            const { output, scope } = this.build(input, { ...options, residuals }, ledger, issueCollector);

            return applyFiltersIndexPolicy(
                pruneFiltersByRelations(output, applyKeySchemaValidation(ledger, options.context, {
                    throwOnFailure: scope.relationsThrowOnFailure,
                    errors: RelationsParseError,
                    issueCollector,
                }), scope.schema as FiltersSchema<RECORD>, issueCollector, residuals),
                this.registry,
                options.schema,
                { throwOnFailure: options.throwOnFailure, issueCollector },
            );
        });
    }

    override async parseAsync<RECORD extends ObjectLiteral = ObjectLiteral>(
        input: unknown,
        options: FiltersParseOptions<RECORD> = {},
    ) : Promise<IFilters> {
        const ledger : RelationLedger = [];
        const residuals = new FiltersResiduals();

        return this.withTraceAsync({ parameter: Parameter.FILTERS }, async (issueCollector) => {
            const { output, scope } = await this.buildAsync(input, { ...options, residuals }, ledger, issueCollector);

            return applyFiltersIndexPolicy(
                pruneFiltersByRelations(output, await applyKeySchemaValidationAsync(ledger, options.context, {
                    throwOnFailure: scope.relationsThrowOnFailure,
                    errors: RelationsParseError,
                    issueCollector,
                }), scope.schema as FiltersSchema<RECORD>, issueCollector, residuals),
                this.registry,
                options.schema,
                { throwOnFailure: options.throwOnFailure, issueCollector },
            );
        });
    }

    parseParameter<RECORD extends ObjectLiteral = ObjectLiteral>(
        input: unknown,
        options: FiltersParseOptions<RECORD>,
        ledger: RelationLedger,
        issueCollector?: IIssueCollector,
    ) : IFilters {
        // whoever opens a trace raises it: driven by the query orchestrator
        // this records into the enclosing one and decides nothing, driven
        // directly it raises its own, so a violation never degrades into a
        // silent drop. A structural abort takes the same route out.
        return this.withTrace({ parameter: Parameter.FILTERS, driver: issueCollector }, (collector) =>
            this.build(input, options, ledger, collector).output);
    }

    async parseParameterAsync<RECORD extends ObjectLiteral = ObjectLiteral>(
        input: unknown,
        options: FiltersParseOptions<RECORD>,
        ledger: RelationLedger,
        issueCollector?: IIssueCollector,
    ) : Promise<IFilters> {
        return this.withTraceAsync({ parameter: Parameter.FILTERS, driver: issueCollector }, async (collector) =>
            (await this.buildAsync(input, options, ledger, collector)).output);
    }

    protected build<RECORD extends ObjectLiteral = ObjectLiteral>(
        input: unknown,
        options: FiltersParseOptions<RECORD>,
        ledger: RelationLedger,
        issueCollector: IIssueCollector,
    ) : {
        output: IFilters,
        scope: FiltersScope<RECORD>,
    } {
        const scope = this.scopeFor(options, ledger, issueCollector);

        const parsed = this.run(input, scope);

        let items: ICondition[] = parsed;

        if (items.length > 0) {
            items = items
                .map((item) => applyFiltersSchemaValidation(item, scope.schema, options.context, {
                    issueCollector,
                    throwOnFailure: options.throwOnFailure,
                    scope,
                    residuals: options.residuals,
                }))
                .filter((item): item is ICondition => typeof item !== 'undefined');
        }

        if (items.length === 0) {
            items = buildFiltersDefaults(scope.schema);
        }

        return {
            output: new Filters(FilterCompoundOperator.AND, items),
            scope,
        };
    }

    protected async buildAsync<RECORD extends ObjectLiteral = ObjectLiteral>(
        input: unknown,
        options: FiltersParseOptions<RECORD>,
        ledger: RelationLedger,
        issueCollector: IIssueCollector,
    ) : Promise<{
        output: IFilters,
        scope: FiltersScope<RECORD>,
    }> {
        const scope = this.scopeFor(options, ledger, issueCollector);

        const parsed = this.run(input, scope);

        let items: ICondition[] = [];

        for (const item of parsed) {
            const validated = await applyFiltersSchemaValidationAsync(item, scope.schema, options.context, {
                issueCollector,
                throwOnFailure: options.throwOnFailure,
                scope,
                residuals: options.residuals,
            });

            if (validated) {
                items.push(validated);
            }
        }

        if (items.length === 0) {
            items = buildFiltersDefaults(scope.schema);
        }

        return {
            output: new Filters(FilterCompoundOperator.AND, items),
            scope,
        };
    }

    protected scopeFor<RECORD extends ObjectLiteral = ObjectLiteral>(
        options: FiltersParseOptions<RECORD>,
        ledger: RelationLedger,
        issueCollector?: IIssueCollector,
    ) : FiltersScope<RECORD> {
        return ResolutionScope.for(this.registry, Parameter.FILTERS, options.schema, {
            relations: options.relations,
            throwOnFailure: options.throwOnFailure,
            strict: options.strict,
            obligationSink: ledger,
            issueCollector,
        });
    }

    parseTyped<RECORD extends ObjectLiteral = ObjectLiteral>(
        input: SimpleFiltersParserInput<RECORD>,
        options: FiltersParseOptions<RECORD> = {},
    ) : IFilters {
        return this.parse(input, options);
    }

    parseTypedAsync<RECORD extends ObjectLiteral = ObjectLiteral>(
        input: SimpleFiltersParserInput<RECORD>,
        options: FiltersParseOptions<RECORD> = {},
    ) : Promise<IFilters> {
        return this.parseAsync(input, options);
    }

    protected run<RECORD extends ObjectLiteral = ObjectLiteral>(
        input: unknown,
        scope: ResolutionScope<`${Parameter.FILTERS}`, RECORD>,
    ) : IFilter[] {
        const { schema } = scope;

        if (!isObject(input)) {
            // absent input is not a failure — schema defaults still apply.
            if (
                typeof input !== 'undefined' &&
                input !== null
            ) {
                scope.refuse({
                    code: ErrorCode.INPUT_INVALID,
                    message: ErrorMessage.inputInvalid(),
                    input,
                });
            }

            return [];
        }

        const { length } = Object.keys(input);

        if (length === 0) {
            return [];
        }

        const normalized = this.groupInput(input, scope);

        const named = schema.name ? normalized.relations[schema.name] : undefined;

        if (schema.name && named) {
            normalized.attributes = {
                ...(normalized.attributes || {}),
                ...named.attributes,
            };
            normalized.relations = {
                ...(normalized.relations || {}),
                ...named.relations,
            };

            delete normalized.relations[schema.name];
        }

        return this.runFor(
            DEFAULT_ID,
            normalized,
            scope,
        );
    }

    /**
     * Group the input into attributes and relations one leaf at a time.
     * A key can be a field and the prefix of another key at once
     * (`name` next to `name.x`): one expanded object holds only one of the
     * two, so the later key would swallow the earlier one, whereas the
     * grouped tree keeps the field among the attributes and the prefix
     * among the relations.
     *
     * @internal
     */
    protected groupInput<RECORD extends ObjectLiteral = ObjectLiteral>(
        input: Record<string, any>,
        scope: FiltersScope<RECORD>,
    ) : TempType {
        const output : TempType = {
            attributes: Object.create(null),
            relations: Object.create(null),
        };

        for (const [path, value] of this.flattenInput(input)) {
            // a key with an empty segment (`realm..name`, `.id`) or an
            // escaped dot (`realm\.x`) would be expanded into another key.
            // Simple filters split a key at its segments, so a dotted alias
            // never applies as a whole here: the key is refused
            // (`keyInvalid` under the failure policy) and dropped, as the
            // other dialects drop or refuse such a key.
            if (this.isUnsplittableKey(path)) {
                // the verdict first: a key the resolver accepts must record
                // no relation obligation, since it is dropped anyway.
                if (!scope.silent().resolveKey(path).success) {
                    scope.resolveKey(path);
                } else {
                    scope.refuse({
                        code: ErrorCode.KEY_INVALID,
                        message: ErrorMessage.keyInvalid(path),
                        key: path,
                        input: path,
                    });
                }

                continue;
            }

            if (this.hasReservedSegment(path)) {
                // a key, not hostile structure: the resolver judges it (and
                // refuses it as `keyInvalid` under the failure policy, like in
                // every dialect). A refused key is dropped here; one the
                // resolver accepted is never dropped, but kept out of the
                // prototype-unsafe expansion below.
                if (scope.resolveKey(path).success) {
                    this.insertLeaf(output, toIssuePath(path), value);
                }

                continue;
            }

            // a key below a wildcard prefix (`attributes.app.theme`) is one
            // key of its level, dots included: it is placed whole, never
            // expanded along its dotted path.
            const wildcard = this.classifyWildcard(path, scope);

            if (wildcard) {
                this.insertLeaf(output, wildcard, value);

                continue;
            }

            // a `Date` is a leaf the object expansion would read as a
            // nested object: it is placed along its dotted path as is.
            if (value instanceof Date) {
                this.insertLeaf(output, toIssuePath(path), value);

                continue;
            }

            // an array value is an assignment of the whole array, which
            // replaces an earlier one; only arrays the index segments of a
            // path generate (`name.0` next to `name.1`) merge.
            this.mergeGrouped(output, this.groupObject(this.expandObject({ [path]: value })), Array.isArray(value));
        }

        return output;
    }

    /**
     * Whether expanding `path` along its dots would read another key: an
     * empty segment, or a backslash in a dotted key (an escaped dot). A
     * backslash in a key without a dot is kept like any other character.
     *
     * @internal
     */
    protected isUnsplittableKey(path: string) : boolean {
        const segments = path.split('.');

        if (segments.length === 1) {
            return false;
        }

        return segments.includes('') || path.includes('\\');
    }

    /**
     * Place one leaf into the grouped tree, whose maps are null-prototype,
     * so any segment is an own key.
     *
     * @internal
     */
    protected insertLeaf(target: TempType, segments: string[], value: unknown) {
        let node = target;

        for (const segment of segments.slice(0, -1)) {
            let next = node.relations[segment];

            if (!next) {
                next = {
                    attributes: Object.create(null),
                    relations: Object.create(null),
                };

                node.relations[segment] = next;
            }

            node = next;
        }

        node.attributes[segments[segments.length - 1] as string] = value;
    }

    /**
     * The leaves of the input, each under the dotted path `expandObject`
     * writes it to. Nesting is bounded by the shared traversal depth, so a
     * crafted deep (or cyclic) input fails typed. An object nested below a
     * reserved name (`{ __proto__: { ... } }`) is hostile structure rather
     * than a key, and is refused as `inputInvalid`.
     *
     * @internal
     */
    protected flattenInput(
        input: Record<string, any>,
        prefix?: string,
        depth = 0,
    ) : [string, unknown][] {
        const output : [string, unknown][] = [];

        for (const [key, value] of Object.entries(input)) {
            const next = depth + key.split('.').length;

            if (next > MAX_TRAVERSAL_DEPTH) {
                throw ParseError.inputInvalid();
            }

            const path = prefix ? `${prefix}.${key}` : key;

            // a `Date` is a value (of a `date` or `date-time` field),
            // never a nested object.
            if (isObject(value) && !(value instanceof Date)) {
                if (this.hasReservedSegment(key)) {
                    throw ParseError.inputInvalid();
                }

                output.push(...this.flattenInput(value, path, next));
            } else {
                output.push([path, value]);
            }
        }

        return output;
    }

    /**
     * Merge a grouped leaf into the grouped tree. A later value of the same
     * field wins, as it does in one expanded object; an array the index
     * segments of a path generate (`tags.1` after `tags.0`) merges into
     * the existing one by index, as it does there. An `explicit` leaf
     * assigns a whole array (`tags: ['a']`), which replaces the existing
     * one.
     *
     * @internal
     */
    protected mergeGrouped(target: TempType, source: TempType, explicit = false) {
        for (const [key, value] of Object.entries(source.attributes)) {
            const existing = target.attributes[key];

            if (!explicit && Array.isArray(existing) && Array.isArray(value)) {
                // slice keeps the holes and leaves the input unmutated.
                const merged = existing.slice();

                value.forEach((element, index) => {
                    merged[index] = element;
                });

                target.attributes[key] = merged;
            } else {
                target.attributes[key] = value;
            }
        }

        for (const [key, relation] of Object.entries(source.relations)) {
            const existing = target.relations[key];

            if (existing) {
                this.mergeGrouped(existing, relation, explicit);
            } else {
                target.relations[key] = relation;
            }
        }
    }

    protected runFor<RECORD extends ObjectLiteral = ObjectLiteral>(
        currentKey: string,
        data: TempType,
        scope: ResolutionScope<`${Parameter.FILTERS}`, RECORD>,
    ) : IFilter[] {
        const output : IFilter[] = [];

        const { attributes } = data;

        let keys = Object.keys(attributes);

        for (const key_ of keys) {
            // a key below a wildcard prefix resolves whole.
            const resolved = scope.resolveKey(scope.isWildcardPath(key_) ? key_ : parseKey(key_).name);

            if (!resolved.success) {
                continue;
            }

            const resolvedName = [...resolved.path, resolved.name].join('.');

            // the wire grammar owns value decoding, including the
            // empty-value verdict; the parser only applies the
            // schema drop-vs-throw policy. A typed field (`json`
            // included) skips scalar coercion (the filters validation
            // casts its text); `null` stays the null check on every
            // type.
            const decoded = decodeFilterWireValue(attributes[key_], { coerce: !readsFilterValueAsText(resolved.scope.fieldType(resolved.name)) });

            if (!decoded.success) {
                // absolute: `resolved.path` is relative to this scope, which
                // sits at `scope.path` inside a nested relation object.
                const path = [...scope.path, ...resolved.path, resolved.name];

                scope.refuse({
                    code: ErrorCode.KEY_VALUE_INVALID,
                    message: ErrorMessage.keyValueInvalid(path.join('.')),
                    path,
                    key: key_,
                    input: attributes[key_],
                });

                continue;
            }

            const filter = new Filter(
                decoded.condition.operator,
                currentKey === DEFAULT_ID ?
                    resolvedName :
                    stringifyKey({ path: currentKey, name: resolvedName }),
                decoded.condition.value,
            );

            output.push(filter);
        }

        keys = Object.keys(data.relations);

        for (const key of keys) {
            const child = scope.descend(key);

            if (!(child instanceof ResolutionScope)) {
                continue;
            }

            const relationData = data.relations[key];

            if (relationData === undefined) {
                continue;
            }

            const children = this.runFor(
                child.segment as string,
                relationData,
                child,
            );

            if (currentKey === DEFAULT_ID) {
                output.push(...children);
            } else {
                output.push(...children.map((child) => new Filter(
                    child.operator as `${FilterFieldOperator}`,
                    stringifyKey({ path: currentKey, name: child.field }),
                    child.value,
                )));
            }
        }

        return output;
    }

    /**
     * Classify the leaf `path` before the grouping: when it names a key
     * below a wildcard prefix of the scope it reaches (`attributes.app.theme`
     * on the root, `user.attributes.app.theme` through the relation `user`),
     * the segments to place it at, the key itself whole
     * (`['user', 'attributes.app.theme']`); `undefined` otherwise. The
     * relation path is walked on a silent probe of `scope`: the walk
     * records no obligation and reports no failure, the parse does both
     * when it resolves the placed key.
     *
     * @internal
     */
    protected classifyWildcard<RECORD extends ObjectLiteral = ObjectLiteral>(
        path: string,
        scope: FiltersScope<RECORD>,
    ) : string[] | undefined {
        if (scope.isWildcardPath(path)) {
            return [path];
        }

        const segments = toIssuePath(path);

        if (segments.length < 2) {
            return undefined;
        }

        const probe = ResolutionScope.for(this.registry, Parameter.FILTERS, scope.schema, {
            throwOnFailure: false,
            obligationSink: [],
        });

        for (let index = 1; index < segments.length; index++) {
            const head = arrayToPath(segments.slice(0, index));

            if (!path.startsWith(`${head}.`)) {
                return undefined;
            }

            const child = probe.descend(head, { optional: true, gated: false });

            if (!(child instanceof ResolutionScope)) {
                return undefined;
            }

            const rest = path.substring(head.length + 1);

            if (child.isWildcardPath(rest)) {
                return [...segments.slice(0, index), rest];
            }
        }

        return undefined;
    }
}
