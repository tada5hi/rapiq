/*
 * Copyright (c) 2025.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import type { Parameter } from '../constants';
import type { Relations } from '../parameter';
import type { Schema } from '../schema';
import type { ObjectLiteral } from '../types';
import type { IIssueCollector } from './issue';
import type { PendingKeyValidation } from './parameter/types';

export type ParseParameterOptions<
    RECORD extends ObjectLiteral = ObjectLiteral,
> = {
    schema?: Schema<RECORD> | string,
    relations?: Relations,
    strict?: boolean,
    /**
     * Call-time override: takes precedence over the schema-level setting.
     * Effective policy is `throwOnFailure ?? schema.throwOnFailure ?? false`,
     * mirroring {@link ParseParameterOptions.strict}.
     */
    throwOnFailure?: boolean,
    /**
     * Caller-defined context forwarded to the schema validate hooks
     * (relations/fields/sorts key validators, filters leaf validator).
     * Opaque to the parser.
     */
    context?: unknown,
    /**
     * Filters only, see {@link ParseQueryOptions.coerce}.
     */
    coerce?: boolean,
};

/**
 * What opening a trace needs to know: which parameter the call parses, and
 * whether an enclosing parse handed one down.
 *
 * An object rather than two positional arguments, because the driver is absent
 * at every entry point and present only when a query parse drives a
 * sub-parser; as positions that reads as a literal `undefined` at half the
 * call sites, saying nothing.
 */
export type ParseTraceContext = {
    parameter: `${Parameter}`,
    /**
     * The enclosing parse's trace. Absent: this call opens and raises its own.
     */
    driver?: IIssueCollector,
};

/**
 * One parse call's trace, and whether this call owns it.
 *
 * `owned` is the whole reason the handle exists: a driven sub-parser records
 * into the enclosing trace and lets the orchestrator decide what to raise,
 * while the call that opened one raises it itself. Carrying the answer beats
 * re-deriving it from an identity comparison at every step, which needed the
 * driver and the collector to travel together and inverted silently when they
 * were swapped.
 */
export type ParseTrace = {
    collector: IIssueCollector,
    owned: boolean,
    /**
     * The parameter this call parses, when it parses exactly one. Decides what
     * a failure is raised as: its parameter's own error class, or the general
     * one for a query parse, which speaks for all five.
     */
    parameter?: `${Parameter}`,
};

/**
 * The pooled relation-authorization ledger the query orchestrator threads
 * through {@link IQueryParameterParser.parseParameter}: each sub-parser appends
 * the relation obligations it traverses, and `BaseQueryParser` evaluates the
 * relations validate hook once per distinct relation across all parameters and
 * prunes the assembled query. An explicit driver argument, never part of the
 * public parse options.
 */
export type RelationLedger = PendingKeyValidation[];

export type ParseQueryOptions<
    RECORD extends ObjectLiteral = ObjectLiteral,
> = {
    fields?: boolean,
    filters?: boolean,
    pagination?: boolean,
    relations?: boolean,
    sorts?: boolean,
    /**
     * @deprecated use {@link ParseQueryOptions.sorts}. Removed in 3.0.
     */
    sort?: boolean,
    /**
     * Opt in to the groups parameter. Unlike the flags above the
     * default is OFF: groups are parsed only when this is `true` or
     * `groups` is listed in {@link ParseQueryOptions.parameters}, so an
     * existing endpoint never starts accepting them by accident. A
     * `parameters` mask that omits `groups` still skips them, even when
     * this is `true`; `false` skips them even when they are listed.
     */
    groups?: boolean,
    /**
     * Opt in to the aggregates parameter; default off, like
     * {@link ParseQueryOptions.groups}.
     */
    aggregates?: boolean,
    /**
     * Process only the listed parameters. A parameter that is not
     * listed is neither parsed nor defaulted — the resulting query
     * leaves it empty, exactly as if neither the input nor the schema
     * had mentioned it (schema defaults such as `pagination.maxLimit`
     * do not materialize). When relations are masked out, relation
     * paths in the other parameters resolve as if the client had
     * requested no relations. Omitting the option processes all
     * parameters.
     */
    parameters?: `${Parameter}`[],
    schema?: Schema<RECORD> | string,
    /**
     * Strict-mode override: takes precedence over the schema-level setting.
     * Under strict mode a parameter without an explicit allow-list rejects
     * every client key instead of falling back to the syntactic name check.
     */
    strict?: boolean,
    /**
     * Call-time override: takes precedence over the schema-level setting.
     * Effective policy is `throwOnFailure ?? schema.throwOnFailure ?? false`,
     * inherited into relation recursion exactly like
     * {@link ParseQueryOptions.strict}.
     */
    throwOnFailure?: boolean,
    /**
     * Caller-defined context (e.g. the authenticated actor) forwarded to
     * every schema validate hook this parse run invokes. Hooks receive
     * `undefined` when no context is supplied. Opaque to the parser;
     * typing happens at the schema definition site
     * (`defineSchema<RECORD, CONTEXT>`).
     */
    context?: unknown,
    /**
     * Read filter operands by the scalar grammar of the wire text
     * dialects (simple, expression): `007` as the number `7`, `true` as
     * a boolean. `false` keeps the operand of a field without a declared
     * type as the text the wire carried, for a receiver that types its
     * values; the `null` literal stays the null check. A typed field is
     * cast either way. An encode of `@rapiq/codec-url` given `false`
     * writes every filter operand as text for such a receiver. Defaults
     * to `true`.
     */
    coerce?: boolean,
};

export interface IParser<
    Input = any,
    Output = any,
    Options extends ObjectLiteral = ObjectLiteral,
> {
    parse(input: Input, options?: Options): Output;

    parseAsync(input: Input, options?: Options): Promise<Output>;
}

/**
 * Contract of a per-parameter sub-parser, as consumed by the
 * query parse orchestration.
 *
 * `parse`/`parseAsync` are the public standalone entry points — they authorize
 * and prune the relations they traverse themselves. `parseParameter`/
 * `parseParameterAsync` are the internal driver the query orchestrator uses:
 * they build the node and append relation obligations to the shared
 * {@link RelationLedger} but defer the single authorization pass (and cross-
 * parameter pruning) to `BaseQueryParser`.
 */
export interface IQueryParameterParser<Output = unknown> {
    parse<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(input: unknown, options?: ParseParameterOptions<RECORD>): Output;

    parseAsync<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(input: unknown, options?: ParseParameterOptions<RECORD>): Promise<Output>;

    parseParameter<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        input: unknown,
        options: ParseParameterOptions<RECORD>,
        ledger: RelationLedger,
        issueCollector?: IIssueCollector,
    ): Output;

    parseParameterAsync<
        RECORD extends ObjectLiteral = ObjectLiteral,
    >(
        input: unknown,
        options: ParseParameterOptions<RECORD>,
        ledger: RelationLedger,
        issueCollector?: IIssueCollector,
    ): Promise<Output>;
}



export type TempType = {
    attributes: Record<string, any>,
    relations: Record<string, TempType>
};
