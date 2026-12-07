/*
 * Copyright (c) 2021-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    BaseParser,
    DEFAULT_ID,
    ErrorCode,
    ErrorMessage,
    Parameter,
    Relation,
    Relations,
    RelationsParseError,
    ResolutionScope,
    applyKeySchemaValidation,
    applyKeySchemaValidationAsync,
    isEmptyParameterInput,
    isObject,
    parseKey,
    toIssuePath,
} from '@rapiq/core';
import type {
    IIssueCollector,
    IRelation,
    IRelations,
    ObjectLiteral,
    RelationLedger,
    RelationsParseOptions,
} from '@rapiq/core';

// --------------------------------------------------

type RelationsScope<RECORD extends ObjectLiteral> = ResolutionScope<`${Parameter.RELATIONS}`, RECORD>;

export class SimpleRelationsParser extends BaseParser<
    RelationsParseOptions,
    IRelations
> {
    parse<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        input: unknown,
        options: RelationsParseOptions<RECORD> = {},
    ) : IRelations {
        const ledger : RelationLedger = [];

        return this.withTrace({ parameter: Parameter.RELATIONS }, (issueCollector) => {
            const { output, scope } = this.build(input, options, ledger, issueCollector);

            return this.prune(output, applyKeySchemaValidation(ledger, options.context, {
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
        options: RelationsParseOptions<RECORD> = {},
    ) : Promise<IRelations> {
        const ledger : RelationLedger = [];

        return this.withTraceAsync({ parameter: Parameter.RELATIONS }, async (issueCollector) => {
            const { output, scope } = this.build(input, options, ledger, issueCollector);

            return this.prune(output, await applyKeySchemaValidationAsync(ledger, options.context, {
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
        options: RelationsParseOptions<RECORD>,
        ledger: RelationLedger,
        issueCollector?: IIssueCollector,
    ) : IRelations {
        // whoever opens a trace raises it: driven by the query orchestrator
        // this records into the enclosing one and decides nothing, driven
        // directly it raises its own, so a violation never degrades into a
        // silent drop. A structural abort takes the same route out.
        return this.withTrace({ parameter: Parameter.RELATIONS, driver: issueCollector }, (collector) =>
            this.build(input, options, ledger, collector).output);
    }

    async parseParameterAsync<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        input: unknown,
        options: RelationsParseOptions<RECORD>,
        ledger: RelationLedger,
        issueCollector?: IIssueCollector,
    ) : Promise<IRelations> {
        // whoever opens a trace raises it: driven by the query orchestrator
        // this records into the enclosing one and decides nothing, driven
        // directly it raises its own, so a violation never degrades into a
        // silent drop. A structural abort takes the same route out.
        return this.withTrace({ parameter: Parameter.RELATIONS, driver: issueCollector }, (collector) =>
            this.build(input, options, ledger, collector).output);
    }

    /**
     * Resolve the requested relations, recording the include obligations into
     * `ledger` (the scope's sink). These pool with the fields/filters/sort
     * traversal obligations so the query orchestrator authorizes each relation
     * once; standalone `parse` authorizes and prunes them itself.
     */
    protected build<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        input: unknown,
        options: RelationsParseOptions<RECORD>,
        ledger: RelationLedger,
        issueCollector: IIssueCollector,
    ) : {
        output: Relations,
        scope: RelationsScope<RECORD>,
    } {
        const scope = ResolutionScope.for(this.registry, Parameter.RELATIONS, options.schema, {
            throwOnFailure: options.throwOnFailure,
            strict: options.strict,
            obligationSink: ledger,
            issueCollector,
        });

        return {
            output: this.parseWithScope(input, scope),
            scope,
        };
    }

    /**
     * A rejected relation also drops every deeper relation reached
     * through it.
     */
    protected prune(relations: Relations, rejected: string[]) : Relations {
        if (rejected.length === 0) {
            return relations;
        }

        return new Relations(relations.value.filter(
            (relation) => rejected.every(
                (name) => relation.name !== name &&
                    !relation.name.startsWith(`${name}.`),
            ),
        ));
    }

    protected parseWithScope<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        input: unknown,
        scope: ResolutionScope<`${Parameter.RELATIONS}`, RECORD>,
    ) : Relations {
        const output = new Relations();

        // only a declared default changes what a blank input means;
        // without one, it parses (and is rejected) as before.
        if (
            scope.path.length === 0 &&
            this.hasDefaults(scope) &&
            isEmptyParameterInput(input)
        ) {
            return this.applyDefaults(scope);
        }

        const normalized = this.includeParents(this.normalize(input, scope));
        const grouped = this.groupArrayByBasePath(normalized);

        const {
            [DEFAULT_ID]: data,
            ...relationsData
        } = grouped;

        if (data) {
            for (const datum of data) {
                const key = parseKey(datum);

                // resolveKey records the include's authorization obligations —
                // every traversed segment plus the target relation itself (a
                // mapping alias may expand to a dotted path) — into the scope's
                // ledger, exactly like a literal dotted key.
                const resolved = scope.resolveKey(key.name);

                if (!resolved.success) {
                    continue;
                }

                output.value.push(new Relation([...resolved.path, resolved.name].join('.')));
            }
        }

        const keys = Object.keys(relationsData);

        for (const key of keys) {
            const child = scope.descend(key);

            if (!(child instanceof ResolutionScope)) {
                continue;
            }

            const relationOutput = this.parseWithScope(relationsData[key], child);

            for (const relation of relationOutput.value) {
                output.value.push(
                    new Relation(`${child.segment}.${relation.name}`),
                );
            }
        }

        return this.withParents(output);
    }

    /**
     * Every include with the relations on its path in front of it. The raw
     * input already names the parents of a dotted key, but an alias that
     * expands to a dotted path (`mapping: { x: 'items.realm' }`) names none:
     * its parents are only known once it is resolved. A parent is on a path
     * the resolution traversed, so it passed the same gates.
     *
     * @internal
     */
    protected withParents(input: Relations) : Relations {
        const output = new Map<string, IRelation>();

        for (const relation of input.value) {
            const parts = relation.name.split('.');

            for (let index = 1; index < parts.length; index++) {
                const name = parts.slice(0, index).join('.');

                if (!output.has(name)) {
                    output.set(name, new Relation(name));
                }
            }

            // two aliases of one path name it twice: it is one include.
            if (!output.has(relation.name)) {
                output.set(relation.name, relation);
            }
        }

        return new Relations(Array.from(output.values()));
    }

    /**
     * The schema's default includes, for a parse the client sent no
     * relations input to. Defaults are server-authored: they are canonical
     * names, so they bypass the alias mapping, the allow-list and the
     * relations hooks (no obligation is recorded), like the fields, filters
     * and sorts defaults do (#1017). They are root relation names, so
     * there are no parents to add. Only the parse root applies them: a
     * child schema's defaults never do.
     *
     * @internal
     */
    protected applyDefaults<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        scope: ResolutionScope<`${Parameter.RELATIONS}`, RECORD>,
    ) : Relations {
        const { default: defaults } = scope.schema;

        if (!defaults) {
            return new Relations();
        }

        return new Relations(defaults.map((name) => new Relation(name)));
    }

    /** @internal */
    protected hasDefaults<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        scope: ResolutionScope<`${Parameter.RELATIONS}`, RECORD>,
    ) : boolean {
        const { default: defaults } = scope.schema;

        return !!defaults && defaults.length > 0;
    }

    // --------------------------------------------------

    protected normalize<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        input: unknown,
        scope: ResolutionScope<`${Parameter.RELATIONS}`, RECORD>,
    ) : string[] {
        const output: string[] = [];

        if (
            typeof input === 'string' ||
            Array.isArray(input)
        ) {
            let temp: unknown[];

            if (typeof input === 'string') {
                temp = input.split(',');
            } else {
                temp = input;
            }

            for (const key of temp) {
                if (typeof key !== 'string') {
                    scope.refuse({
                        code: ErrorCode.INPUT_INVALID,
                        message: ErrorMessage.inputInvalid(),
                        input: key,
                    });

                    continue;
                }

                output.push(key);
            }

            return output;
        }

        if (isObject(input)) {
            const keys = Object.keys(input);

            for (const key of keys) {
                const value = input[key];

                if (typeof value === 'string') {
                    output.push(`${key}.${value}`);

                    continue;
                }

                scope.refuse({
                    code: ErrorCode.INPUT_INVALID,
                    message: ErrorMessage.inputInvalid(),
                    path: [...scope.path, ...toIssuePath(key)],
                    input: value,
                });
            }

            return output;
        }

        if (input === undefined || input === null || input === '') {
            return [];
        }

        scope.refuse({
            code: ErrorCode.INPUT_INVALID,
            message: ErrorMessage.inputInvalid(),
            input,
        });

        return [];
    }

    protected includeParents(
        data: string[],
    ) : string[] {
        const output : string[] = [...data].reverse();

        for (const datum of data) {
            // each parent in the client's own spelling (`realm.0` stays
            // `realm.0`), cut at an unescaped dot: an escaped dot stays in
            // its segment. A malformed path (`realm..owner.name`, `.realm`)
            // adds no parent with an empty segment; the path itself is
            // refused once.
            for (let index = datum.length - 1; index > 0; index--) {
                if (datum[index] !== '.' || isEscapedAt(datum, index)) {
                    continue;
                }

                const value = datum.substring(0, index);

                if (value.split('.').includes('') || output.includes(value)) {
                    continue;
                }

                output.push(value);
            }
        }

        return output.reverse();
    }
}

/**
 * Whether the character at `index` is escaped: an odd run of backslashes
 * precedes it.
 */
function isEscapedAt(input: string, index: number) : boolean {
    let count = 0;

    for (let cursor = index - 1; cursor >= 0 && input[cursor] === '\\'; cursor--) {
        count++;
    }

    return count % 2 === 1;
}
