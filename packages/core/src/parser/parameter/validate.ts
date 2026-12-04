import type {
    CallValidatableSchema,
    KeyValidatableSchema,
    KeyValidationOptions,
    PendingKeyValidation,
} from './types';
/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isPromiseLike, toIssuePath } from '../../utils';
import { Parameter } from '../../constants';
import {
    ErrorCode,
    ErrorMessage,
    SchemaError,
    buildIssue,
} from '../../errors';
import type { IssueInput } from '../../errors';

import { isCondition } from '../../parameter';
import type { DeferredGate, KeyValueGate } from '../../parameter';

import type { KeyValidationVerdict, KeyValidationVerdictRecord } from '../../schema';
import type { MaybeAsync } from '../../types';

/**
 * Evaluate the recorded validate-hook obligations. Returns the output
 * names (paths) of rejected keys for the caller to prune — or throws
 * the parameter's ParseError (`ErrorCode.KEY_VALIDATE_REJECTED`) under
 * `throwOnFailure`, naming the full client-facing path. Duplicate
 * obligations (the same key recorded twice, e.g. from duplicated
 * client input) invoke the hook once. A hook returning a Promise here
 * means the caller sits behind a synchronous `parse()`; that is
 * refused the same way as an async filters validator.
 */
export function applyKeySchemaValidation(
    pending: PendingKeyValidation[],
    context: unknown,
    options: KeyValidationOptions,
) : string[] {
    const rejected : string[] = [];
    const entries = dedupe(pending);
    const batches = new BatchCache();

    for (const entry of entries) {
        if (!entry.schema.hasValidator()) {
            continue;
        }

        let verdict : KeyValidationVerdict;

        if (entry.schema.hasManyValidator?.()) {
            const record = batches.resolve(
                entry,
                entries,
                (schema, names, path) => refuseAsync(schema.validateMany!(names, context, path)),
            );

            verdict = refuseAsync(readVerdict(record, entry.key));
        } else {
            verdict = refuseAsync(
                entry.schema.validate(entry.key, context, scopePathOf(entry)),
            );
        }

        if (!settle(verdict, entry, options)) {
            reject(entry, options);

            rejected.push(entry.path);
        }
    }

    return rejected;
}

/**
 * Async counterpart of {@link applyKeySchemaValidation}. Hooks are
 * awaited sequentially so observable execution order matches the
 * synchronous pass.
 */
export async function applyKeySchemaValidationAsync(
    pending: PendingKeyValidation[],
    context: unknown,
    options: KeyValidationOptions,
) : Promise<string[]> {
    const rejected : string[] = [];
    const entries = dedupe(pending);
    const batches = new BatchCache();

    for (const entry of entries) {
        if (!entry.schema.hasValidator()) {
            continue;
        }

        let verdict : KeyValidationVerdict;

        if (entry.schema.hasManyValidator?.()) {
            const record = await batches.resolveAsync(
                entry,
                entries,
                (schema, names, path) => schema.validateMany!(names, context, path),
            );

            verdict = await readVerdict(record, entry.key);
        } else {
            verdict = await entry.schema.validate(entry.key, context, scopePathOf(entry));
        }

        if (!settle(verdict, entry, options)) {
            reject(entry, options);

            rejected.push(entry.path);
        }
    }

    return rejected;
}

/**
 * Bind a fields `validate` / `validateMany` hook into a deferred gate
 * ({@link DeferredGate}) for the whole-prefix read of `prefix`, with the
 * context of the parse that bound it. The hook judges each loaded key
 * under its full name (`<prefix>.<key>`) and the relation path of the
 * governing schema (`path`, `''` for the root), as it judges a named key
 * at parse time; the gate answers with the kept keys below the prefix.
 * Without `prefix` the names are judged as given. Undefined when the
 * schema declares no hook.
 *
 * The gate keeps a key under the parse-time rule: a truthy verdict
 * accepts it. A condition verdict gates the value of a requested field
 * and has no meaning for a key nobody requested, so it drops the key, as
 * do a falsy verdict and a key the verdict record omits. The batched
 * hook runs once per call over the deduplicated keys, the per-key hook
 * once per key in order.
 *
 * The gate stays synchronous while the hook answers synchronously. With
 * `sync` (bound by a synchronous `parse()`), a hook answering with a
 * Promise is refused with `SCHEMA_VALIDATOR_ASYNC_REQUIRES_ASYNC_PARSER`,
 * as for named keys; otherwise such a hook makes the gate answer with a
 * Promise, the per-key hook then awaited sequentially.
 *
 * For the dialect fields parsers, which bind it onto a whole-prefix
 * read; not a stable API.
 *
 * @experimental
 */
export function bindDeferredGate(
    schema: KeyValidatableSchema,
    context: unknown,
    options: {
        sync?: boolean, 
        prefix?: string, 
        path?: string 
    } = {},
) : DeferredGate | undefined {
    if (!schema.hasValidator()) {
        return undefined;
    }

    const sync = options.sync ?? false;
    const path = options.path ?? '';
    const { prefix } = options;

    const gate = (keys: string[]) : MaybeAsync<string[]> => {
        if (schema.hasManyValidator?.() && schema.validateMany) {
            const record = schema.validateMany(keys, context, path);

            if (isPromiseLike(record)) {
                if (sync) {
                    refuseAsync(record);
                }

                return Promise.resolve(record).then((value) => keepAccepted(keys, value));
            }

            return keepAccepted(keys, record);
        }

        const output : string[] = [];

        for (let i = 0; i < keys.length; i++) {
            const key = keys[i] as string;
            const verdict = schema.validate(key, context, path);

            if (isPromiseLike(verdict)) {
                if (sync) {
                    refuseAsync(verdict);
                }

                return settleKeysAsync(schema, context, path, keys.slice(i + 1), output, key, verdict);
            }

            if (isAccepted(verdict)) {
                output.push(key);
            }
        }

        return output;
    };

    return (input) => {
        const names = [...new Set(input)];

        if (names.length === 0) {
            return [];
        }

        if (typeof prefix === 'undefined') {
            return gate(names);
        }

        const head = `${prefix}.`;
        const strip = (kept: string[]) => kept
            .filter((key) => key.startsWith(head))
            .map((key) => key.substring(head.length));
        const kept = gate(names.map((name) => head + name));

        if (isPromiseLike(kept)) {
            return Promise.resolve(kept).then(strip);
        }

        return strip(kept);
    };
}

/**
 * Bind a fields `validate` / `validateMany` hook of a parent schema into
 * the deferred key gate of one of its key-value relations
 * ({@link KeyValueGate}), with the context of the parse that
 * bound it and the root scope (`''`), as at parse time. The gate takes
 * and answers query keys (`<relation>.<key>`); see
 * {@link bindDeferredGate} for the verdict rules. Undefined when the
 * schema declares no hook.
 */
export function bindKeyValueGate(
    schema: KeyValidatableSchema,
    context: unknown,
    options: { sync?: boolean } = {},
) : KeyValueGate | undefined {
    return bindDeferredGate(schema, context, { sync: options.sync });
}

/**
 * A loaded key is kept on a truthy verdict that is no condition.
 */
function isAccepted(verdict: unknown) : boolean {
    return !!verdict && !isCondition(verdict) && !isPromiseLike(verdict);
}

/**
 * The keys a verdict record accepts, read through `hasOwnProperty` like
 * at parse time, in key order.
 */
function keepAccepted(keys: string[], record: KeyValidationVerdictRecord) : string[] {
    return keys.filter((key) => Object.prototype.hasOwnProperty.call(record, key) &&
        isAccepted(record[key]));
}

async function settleKeysAsync(
    schema: KeyValidatableSchema,
    context: unknown,
    path: string,
    rest: string[],
    output: string[],
    key: string,
    pending: PromiseLike<KeyValidationVerdict>,
) : Promise<string[]> {
    if (isAccepted(await pending)) {
        output.push(key);
    }

    for (const next of rest) {
        if (isAccepted(await schema.validate(next, context, path))) {
            output.push(next);
        }
    }

    return output;
}

/**
 * Run a groups or aggregates validate hook once per resolved node, in
 * order. Returns the accepted nodes and hands each rejected one to
 * `reject`: these parameters have no drop path, so the caller records it.
 * A hook answering with a Promise is refused, as behind every `parse()`.
 */
export function applyCallSchemaValidation<NODE>(
    nodes: NODE[],
    schema: CallValidatableSchema<NODE> | undefined,
    context: unknown,
    reject: (node: NODE) => void,
) : NODE[] {
    if (!schema?.hasValidator()) {
        return nodes;
    }

    return nodes.filter((node) => settleCall(refuseAsync(schema.validate(node, context)), node, reject));
}

/**
 * Async counterpart of {@link applyCallSchemaValidation}. Hooks are
 * awaited sequentially, in node order.
 */
export async function applyCallSchemaValidationAsync<NODE>(
    nodes: NODE[],
    schema: CallValidatableSchema<NODE> | undefined,
    context: unknown,
    reject: (node: NODE) => void,
) : Promise<NODE[]> {
    if (!schema?.hasValidator()) {
        return nodes;
    }

    const output : NODE[] = [];

    for (const node of nodes) {
        if (settleCall(await schema.validate(node, context), node, reject)) {
            output.push(node);
        }
    }

    return output;
}

/**
 * A term has no column to gate, so a condition rejects it like a falsy
 * verdict (the sorts and relations rule).
 */
function settleCall<NODE>(
    verdict: KeyValidationVerdict,
    node: NODE,
    reject: (node: NODE) => void,
) : boolean {
    if (verdict && !isCondition(verdict)) {
        return true;
    }

    reject(node);

    return false;
}

/**
 * Memoizes one `validateMany` result per batch. The batch unit is
 * (governing schema instance, scope path): a single registered schema
 * can govern two relation positions of the same query (`items.realm`
 * and `other.realm`), and each is a distinct authorization question.
 * Batches resolve lazily, at the first deduped entry belonging to one,
 * so the hook fires in recorded order like the per-key hook does.
 */
class BatchCache {
    protected records : Map<KeyValidatableSchema, Map<string, KeyValidationVerdictRecord>>;

    constructor() {
        this.records = new Map();
    }

    resolve(
        entry: PendingKeyValidation,
        entries: PendingKeyValidation[],
        run: (
            schema: KeyValidatableSchema,
            names: string[],
            path: string,
        ) => KeyValidationVerdictRecord,
    ) : KeyValidationVerdictRecord {
        const path = scopePathOf(entry);
        const cached = this.read(entry.schema, path);

        if (cached) {
            return cached;
        }

        const record = run(
            entry.schema,
            batchKeys(entries, entry.schema, path),
            path,
        );

        return this.write(entry.schema, path, record);
    }

    async resolveAsync(
        entry: PendingKeyValidation,
        entries: PendingKeyValidation[],
        run: (
            schema: KeyValidatableSchema,
            names: string[],
            path: string,
        ) => MaybeAsync<KeyValidationVerdictRecord>,
    ) : Promise<KeyValidationVerdictRecord> {
        const path = scopePathOf(entry);
        const cached = this.read(entry.schema, path);

        if (cached) {
            return cached;
        }

        const record = await run(
            entry.schema,
            batchKeys(entries, entry.schema, path),
            path,
        );

        return this.write(entry.schema, path, record);
    }

    protected read(
        schema: KeyValidatableSchema,
        path: string,
    ) : KeyValidationVerdictRecord | undefined {
        return this.records.get(schema)?.get(path);
    }

    protected write(
        schema: KeyValidatableSchema,
        path: string,
        record: KeyValidationVerdictRecord,
    ) : KeyValidationVerdictRecord {
        let paths = this.records.get(schema);

        if (!paths) {
            paths = new Map();
            this.records.set(schema, paths);
        }

        paths.set(path, record);

        return record;
    }
}

/**
 * The dotted relation path of the schema governing an obligation.
 * Every recorded `path` ends with its `key`: root entries record
 * `path === key`, and parsers prefix a relation segment while their
 * recursion unwinds, so the remaining prefix is the governing scope.
 */
function scopePathOf(entry: PendingKeyValidation) : string {
    const offset = entry.path.length - entry.key.length - 1;

    if ((offset < 0) || (entry.path.charAt(offset) !== '.' ||
        entry.path.slice(offset + 1) !== entry.key)) {
        return '';
    }

    // the key must sit on a segment boundary, not merely be a suffix of the
    // path: without this, an obligation like { key: 'me', path: 'awesome' }
    // would report the governing scope as 'awes'. That path is handed to the
    // hook as an authorization input and partitions the batches, so a recorder
    // that breaks the invariant must fall back to the root rather than invent
    // a relation path that does not exist.


    return entry.path.slice(0, offset);
}

/**
 * Keys of one batch: every deduped obligation governed by `schema` at
 * `path`, in recorded order, without repeats.
 */
function batchKeys(
    entries: PendingKeyValidation[],
    schema: KeyValidatableSchema,
    path: string,
) : string[] {
    const output : string[] = [];

    for (const entry of entries) {
        if (entry.schema !== schema || scopePathOf(entry) !== path) {
            continue;
        }

        if (!output.includes(entry.key)) {
            output.push(entry.key);
        }
    }

    return output;
}

/**
 * A key absent from a batch record is rejected, mirroring the
 * `undefined`-rejects rule of the per-key hook. Read through
 * `hasOwnProperty` so inherited prototype members (`constructor`,
 * `toString`, …) cannot forge an acceptance.
 *
 * The declared record maps to plain verdicts, but a hook may hand back
 * a promise per key regardless of the type. That is settled like a
 * per-key verdict, refused by the sync driver and awaited by the async
 * one, because a thenable is truthy and would otherwise turn a hook
 * meaning "reject" into an acceptance.
 */
function readVerdict(
    record: KeyValidationVerdictRecord,
    name: string,
) : MaybeAsync<KeyValidationVerdict> {
    if (!Object.prototype.hasOwnProperty.call(record, name)) {
        return false;
    }

    return record[name];
}

/**
 * Accept, reject, or record the condition of one verdict. Returns
 * whether the key survives. A condition gates the VALUE of a projected
 * column, so it is honoured for the fields parameter only, and only
 * when the caller supplied a sink to carry it onward; a sort key or a
 * relation has no column to gate, and a condition there is refused
 * rather than silently dropped.
 */
function settle(
    verdict: KeyValidationVerdict,
    entry: PendingKeyValidation,
    options: KeyValidationOptions,
) : boolean {
    if (isCondition(verdict)) {
        if (
            options.conditions &&
            entry.schema.parameter === Parameter.FIELDS
        ) {
            options.conditions.set(entry.path, verdict);

            return true;
        }

        return false;
    }

    return !!verdict;
}

/**
 * A hook rejection: recorded into the trace when the parse collects one, and
 * thrown where it is found otherwise (a standalone pass outside a parse). The
 * thrown error carries the same issue, so a catching driver can merge the
 * position rather than synthesize a path-less one.
 */
function reject(
    entry: PendingKeyValidation,
    options: KeyValidationOptions,
) : void {
    const throwOnFailure = entry.throwOnFailure ?? options.throwOnFailure;

    if (!throwOnFailure) {
        return;
    }

    const issue : IssueInput = {
        code: ErrorCode.KEY_VALIDATE_REJECTED,
        parameter: entry.schema.parameter,
        path: toIssuePath(entry.path),
        message: ErrorMessage.keyValidateRejected(entry.path),
    };

    if (options.issueCollector) {
        options.issueCollector.add(issue);

        return;
    }

    throw options.errors.keyValidateRejected(entry.path, [buildIssue(issue)]);
}

function dedupe(pending: PendingKeyValidation[]) : PendingKeyValidation[] {
    const seen = new Map<KeyValidatableSchema, Set<string>>();

    return pending.filter((entry) => {
        let paths = seen.get(entry.schema);

        if (!paths) {
            paths = new Set();
            seen.set(entry.schema, paths);
        }

        const id = `${entry.key} ${entry.path}`;

        if (paths.has(id)) {
            return false;
        }

        paths.add(id);

        return true;
    });
}

/**
 * Refuse a hook that answered asynchronously while the caller sits behind
 * a synchronous `parse()`. The pending promise is settled defensively so
 * a rejecting hook cannot surface as an unhandled rejection.
 */
function refuseAsync<T>(input: MaybeAsync<T>) : T {
    if (isPromiseLike(input)) {
        void Promise.resolve(input).catch(() => undefined);

        throw SchemaError.validatorAsyncRequiresAsyncParser();
    }

    return input;
}
