/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    isObject,
    toCanonicalUuid,
    toDate,
} from '@rapiq/core';
import type { DialectOptions, TemporalKind } from '@rapiq/adapter-sql';
import { FiltersBaseAdapter } from '@rapiq/adapter-sql';
import type { ColumnType, EntityMetadata, SelectQueryBuilder } from 'typeorm';
import { DateUtils } from 'typeorm';
import {
    BIGINT_COLUMN_TYPES,
    DATE_COLUMN_FORMATS,
    DECIMAL_COLUMN_TYPES,
    FLOAT_COLUMN_TYPES,
    INTEGER_COLUMN_TYPES,
    JSON_COLUMN_TYPES,
    TEXT_COLUMN_TYPES,
    UUID_COLUMN_TYPES,
} from './column-type';
import { resolveQueryDialect } from '../dialect';
import type { TypeormKeyContext } from './keys';
import { assertNoMapKey, findRelationPathMetadata } from './metadata';
import type { RelationsAdapter } from './relations';

/**
 * Column types whose values are strings and therefore participate in
 * case-insensitive folding (the equality family and the anchored
 * operators). Non-string columns never fold: lower() on them is wasted
 * work at best and a type error at worst (e.g. `lower(integer)` on
 * postgres).
 *
 * `citext` is deliberately absent although it is a string type: its own
 * comparison and LIKE operators are already case-insensitive, so folding
 * it only discards the citext index.
 */
const CASE_FOLDABLE_COLUMN_TYPES = new Set<string>([
    ...TEXT_COLUMN_TYPES,
    // typeorm stores these as text and hydrates them itself, so a
    // filter on one compares against the stored string
    'simple-array',
    'simple-json',
    'simple-enum',
]);

function isCaseFoldableColumnType(type: ColumnType) : boolean {
    if (type === String) {
        return true;
    }

    return typeof type === 'string' && CASE_FOLDABLE_COLUMN_TYPES.has(type);
}

/**
 * Column types a `sum` aggregate accepts on every dialect that declares
 * them. Booleans are absent: pg has no `sum(boolean)`, so summing one
 * would pass here and fail inside the database. So are `money` and
 * `smallmoney`: pg returns their sum as locale-formatted text.
 */
const NUMERIC_COLUMN_TYPES = new Set<string>([
    ...INTEGER_COLUMN_TYPES,
    ...BIGINT_COLUMN_TYPES,
    ...DECIMAL_COLUMN_TYPES,
    ...FLOAT_COLUMN_TYPES,
]);

function isNumericColumnType(type: ColumnType) : boolean {
    if (type === Number) {
        return true;
    }

    return typeof type === 'string' && NUMERIC_COLUMN_TYPES.has(type);
}

/**
 * A bare calendar date, the form a date-only column stores and the
 * form a client sends for one.
 */
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The fractional second digits of a timestamp string past the
 * milliseconds a `Date` holds.
 */
const SUB_MILLISECONDS = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}\.\d{3}(\d+)/;

/**
 * The digits of a timestamp string past its milliseconds, trailing
 * zeros dropped (`'.123450'` has `'45'`), or `''`. A `format:
 * 'date-time'` cast keeps them, and a `timestamp(6)` column compares
 * them, so binding the operand through a `Date` must not drop them.
 */
function readSubMilliseconds(value: unknown) : string {
    if (typeof value !== 'string') {
        return '';
    }

    const digits = SUB_MILLISECONDS.exec(value)?.[1];

    return digits ? digits.replace(/0+$/, '') : '';
}

/**
 * The connection types whose native `json` column compares with a SQL
 * scalar as the JSON scalar it denotes (mysql reads `'hello'` as the
 * JSON string `"hello"`), so an operand binds there as given. MariaDB
 * is absent: its `json` is a `LONGTEXT` compared as text, like
 * `simple-json`, and typeorm tells it apart by the connection type
 * (`'mariadb'`) only.
 */
const SCALAR_JSON_DRIVERS = new Set<string>(['mysql', 'aurora-mysql']);

/**
 * The connection types whose `json` column (unlike `jsonb`) has no
 * equality or ordering operator at all.
 */
const INCOMPARABLE_JSON_DRIVERS = new Set<string>(['postgres', 'aurora-postgres']);

/**
 * The JSON text of a json column operand: a document compares with
 * the JSON it is written as (`"hello"`, `7`, `true`), never with the
 * bare text, which postgres refuses as malformed JSON. A `BigInt` is
 * written as its digits (a JSON number). A value JSON cannot write (a
 * non-finite number, a cyclic object, a function) is refused as an
 * invalid operand, never handed on as a server error.
 */
function encodeJsonOperand(field: string, value: unknown) : string {
    if (typeof value === 'bigint') {
        return `${value}`;
    }

    if (typeof value === 'number' && !Number.isFinite(value)) {
        throw AdapterError.keyValueInvalid(field);
    }

    let output : string | undefined;

    try {
        output = JSON.stringify(value);
    } catch {
        throw AdapterError.keyValueInvalid(field);
    }

    if (typeof output !== 'string') {
        throw AdapterError.keyValueInvalid(field);
    }

    return output;
}

function resolveDateColumnFormat(type: ColumnType) : TemporalKind | undefined {
    if (type === Date) {
        return 'datetime';
    }

    if (typeof type !== 'string') {
        return undefined;
    }

    return DATE_COLUMN_FORMATS[type];
}

/**
 * TypeORM parameters are global to the query builder and last-write-wins,
 * so every filter application needs its own namespace: positional names
 * like `:0` would silently rebind a caller-owned `:0` parameter, or, on
 * a re-run, the previous run's clauses. A namespace that a parameter
 * already on the builder starts with is skipped, so a caller's own
 * `rapiq_*` name is never rebound either.
 */
let PARAM_NAMESPACE_SEQ = 0;

function nextParamNamespace(queryBuilder: SelectQueryBuilder<any>) : string {
    const keys = Object.keys(queryBuilder.expressionMap.parameters);

    let namespace : string;
    let hasConflictingParameter: boolean;

    do {
        PARAM_NAMESPACE_SEQ += 1;
        namespace = `rapiq_${PARAM_NAMESPACE_SEQ}_`;
        hasConflictingParameter = keys.some((key) => key.startsWith(namespace));
    } while (hasConflictingParameter);

    return namespace;
}

/**
 * Resolve a (possibly relation-dotted) property path to its column,
 * descending through relation metadata segment by segment; embedded
 * paths resolve through the plain column lookup per step.
 */
function isEntityMetadata(input: unknown) : input is EntityMetadata {
    return isObject(input) &&
        typeof (input as EntityMetadata).findColumnWithPropertyPath === 'function';
}

function findColumnByPropertyPath(metadata: EntityMetadata, path: string) {
    let current = metadata;
    const segments = path.split('.');

    for (let i = 0; i < segments.length; i++) {
        const segment = segments[i];

        if (!segment) {
            return undefined;
        }

        const column = current.findColumnWithPropertyPath(segments.slice(i).join('.'));

        if (column) {
            return column;
        }

        const relation = current.findRelationWithPropertyPath(segment);

        if (!relation) {
            return undefined;
        }

        current = relation.inverseEntityMetadata;
    }

    return undefined;
}

export class FiltersAdapter extends FiltersBaseAdapter<RelationsAdapter> {
    protected queryBuilder : SelectQueryBuilder<any>;

    protected dialect : DialectOptions;

    protected paramNamespace : string;

    constructor(queryBuilder: SelectQueryBuilder<any>, relations: RelationsAdapter) {
        super(relations);

        this.queryBuilder = queryBuilder;
        this.dialect = resolveQueryDialect(queryBuilder);
        this.paramNamespace = nextParamNamespace(queryBuilder);
    }

    override clear() {
        super.clear();

        // a fresh namespace per run: clauses a previous run left on the
        // builder keep their own bindings instead of being rebound.
        this.paramNamespace = nextParamNamespace(this.queryBuilder);
    }

    rootAlias(): string | undefined {
        return this.queryBuilder.alias;
    }

    escapeField(field: string) {
        return this.queryBuilder.escape(field);
    }

    paramPlaceholder(index: number) : string {
        return `:${this.paramNamespace}${index - 1}`;
    }

    override isRegexpSupported() : boolean {
        return typeof this.dialect.regexp !== 'undefined';
    }

    regexp(field: string, placeholder: string, ignoreCase: boolean): string {
        if (this.dialect.regexp) {
            return this.dialect.regexp(field, placeholder, ignoreCase);
        }

        throw AdapterError.featureUnsupported('regexp');
    }

    override mod(field: string, divisorPlaceholder: string, remainderPlaceholder: string): string {
        if (this.dialect.mod) {
            return this.dialect.mod(field, divisorPlaceholder, remainderPlaceholder);
        }

        throw AdapterError.featureUnsupported('filters:mod');
    }

    override castText(input: string, field?: string) : string {
        // citext is not case-foldable because its native LIKE already folds.
        // Casting it to text would silently make matching case-sensitive.
        if (field && this.resolveColumn(field)?.type === 'citext') {
            return input;
        }

        return this.dialect.castText?.(input) ?? super.castText(input);
    }

    override caseFold(input: string) : string {
        if (this.dialect.caseFold) {
            return this.dialect.caseFold(input);
        }

        return super.caseFold(input);
    }

    override caseFoldLike(input: string) : string {
        if (this.dialect.caseFoldLike) {
            return this.dialect.caseFoldLike(input);
        }

        return this.caseFold(input);
    }

    override isLikeBracketWildcard() : boolean {
        return !!this.dialect.likeBracketWildcard;
    }

    /**
     * The column a (possibly relation-dotted) property path addresses,
     * or undefined when the builder carries no entity metadata or the
     * path resolves to none. On another table (`createForeignChild`)
     * the path is a property of that table's entity, when the columns
     * carry its metadata.
     */
    protected resolveColumn(path: string) {
        if (this.foreign) {
            const { target } = this.foreign;

            return isEntityMetadata(target) ? target.findColumnWithPropertyPath(path) : undefined;
        }

        const { mainAlias } = this.queryBuilder.expressionMap;

        if (!mainAlias || !mainAlias.hasMetadata) {
            return undefined;
        }

        return findColumnByPropertyPath(mainAlias.metadata, path);
    }

    override isCaseFoldable(field: string) : boolean {
        const column = this.resolveColumn(field);

        if (!column) {
            return super.isCaseFoldable(field);
        }

        return isCaseFoldableColumnType(column.type);
    }

    /**
     * How a bucketed column stores time, read from the entity
     * metadata: a zone-aware column is truncated as an instant in UTC,
     * a date-only column as a calendar day. A column that is not
     * temporal answers undefined, which the grouped clauses refuse
     * typed (`groups:bucket-type`). A builder without metadata, or a
     * path it cannot resolve, keeps the base default.
     */
    override temporalKind(field: string) : TemporalKind | undefined {
        const column = this.resolveColumn(field);

        if (!column) {
            return super.temporalKind(field);
        }

        return resolveDateColumnFormat(column.type);
    }

    /**
     * Whether a summed column holds numbers, read from the entity
     * metadata: the grouped clauses refuse any other column typed
     * (`aggregates:sum-type`) instead of letting the database fail
     * (pg has no `sum(character varying)`, nor `sum(integer[])`). A
     * builder without metadata, or a path it cannot resolve, keeps the
     * base default.
     */
    override isNumeric(field: string) : boolean {
        const column = this.resolveColumn(field);

        if (!column) {
            return super.isNumeric(field);
        }

        return !column.isArray && isNumericColumnType(column.type);
    }

    /**
     * Bind a date operand in the form its column stores, so the
     * comparison happens between two values of the same shape. A wire
     * value reaches the adapter as whatever a query string can carry,
     * and the column's transformer runs on read only, so binding it
     * unchanged compares an ISO string against the driver's own
     * storage format: on sqlite the two differ on the `' '`/`'T'`
     * byte, which inverts every range comparison.
     *
     * A zone-less column is written in UTC (what typeorm's sqlite
     * driver does unconditionally, and what a UTC-configured
     * connection does elsewhere), so that is the zone the operand is
     * spelled in.
     *
     * A json column (`json`, `jsonb`, `simple-json`) holds a document:
     * the operand binds as its JSON text (`'hello'` as `'"hello"'`),
     * which postgres reads as a document of the column's type and
     * sqlite and MariaDB (whose `json` is text) compare with the stored
     * text. Mysql's native `json` column reads a bare scalar as JSON
     * itself and binds it as given; a non-finite number, which no JSON
     * spells, is refused there too. A native array of documents
     * (`jsonb[]`) binds as the array it is. Postgres' plain `json` column has no equality or ordering at all:
     * such a filter is refused (`filters:comparison`), a null check
     * still works.
     */
    override bindValue(field: string, value: unknown) : unknown {
        if (value === null || typeof value === 'undefined') {
            return value;
        }

        const column = this.resolveColumn(field);

        if (!column) {
            return value;
        }

        if (typeof column.type === 'string' && UUID_COLUMN_TYPES.has(column.type)) {
            // postgres and mssql fail the whole query on a malformed
            // uuid, while sqlite and mysql store it as text and match
            // nothing: refuse it here so every dialect answers with the
            // same client error.
            // Normalizing rather than refusing keeps every spelling
            // postgres accepts working there, and makes it match on
            // sqlite, whose text column compares case-sensitively.
            const uuid = typeof value === 'string' ? toCanonicalUuid(value) : undefined;

            if (!uuid) {
                throw AdapterError.keyValueInvalid(field);
            }

            return uuid;
        }

        if (typeof column.type === 'string' && JSON_COLUMN_TYPES.has(column.type)) {
            const driver = this.queryBuilder.connection.options.type;

            if (column.type === 'json' && INCOMPARABLE_JSON_DRIVERS.has(driver)) {
                // postgres answers `json = ...` with 42883, a server
                // error for a client's filter: refuse it typed.
                throw AdapterError.keyComparisonUnsupported(field);
            }

            // a native array of documents (`jsonb[]`) binds as an
            // array, which the driver writes as an array literal.
            if (column.isArray) {
                return value;
            }

            if (typeof value === 'number' && !Number.isFinite(value)) {
                throw AdapterError.keyValueInvalid(field);
            }

            if (column.type === 'json' && SCALAR_JSON_DRIVERS.has(driver)) {
                return value;
            }

            return encodeJsonOperand(field, value);
        }

        const format = resolveDateColumnFormat(column.type);

        if (!format) {
            return value;
        }

        const date = toDate(value);

        if (!date) {
            // a malformed date would otherwise reach the driver, which
            // answers a bad client value with a server error.
            throw AdapterError.keyValueInvalid(field);
        }

        if (format === 'instant') {
            // `toISOString()` always ends in `.SSSZ`.
            const output = date.toISOString();

            return `${output.slice(0, -1)}${readSubMilliseconds(value)}Z`;
        }

        if (format === 'date') {
            // a calendar date needs no conversion at all, and must not
            // get one: `mixedDateToDateString` reads local calendar
            // parts unless the column opts into `utc`, so a round trip
            // through an instant (UTC midnight) lands on the previous
            // day on any negative-offset host. `toDate` above still
            // ran, so an impossible day was already refused.
            if (typeof value === 'string' && CALENDAR_DATE.test(value)) {
                return value;
            }

            // an operand that does carry a clock has to pick a day:
            // mirror `utc`, the option typeorm writes the column with.
            return DateUtils.mixedDateToDateString(date, { utc: column.utc });
        }

        // the datetime string always ends in `.SSS`.
        return `${DateUtils.mixedDateToUtcDatetimeString(date)}${readSubMilliseconds(value)}`;
    }

    /**
     * WHERE fragments are raw SQL built from escaped identifiers
     * (`"user"."realm_id"`). typeorm's whole-query property-name
     * replacement only rewrites an unescaped `alias.property`, so it
     * never reaches them, and property paths must resolve to their
     * database column names here.
     */
    override resolveFieldName(name: string, relationPath?: string) : string {
        const column = this.resolveColumn(relationPath ? `${relationPath}.${name}` : name);

        if (!column) {
            return super.resolveFieldName(name, relationPath);
        }

        return column.databaseName;
    }

    /**
     * A key below a map column is refused (`filters:map-key`): it would
     * render as a column that does not exist. A column of another table
     * (`createForeignChild`) is never one.
     */
    override buildField(input: string) : string {
        if (!this.foreign) {
            assertNoMapKey(this.queryBuilder, this.fieldPrefix + input, 'filters');
        }

        return super.buildField(input);
    }

    /**
     * Whether the relation path `path` ends in a one-to-many or
     * many-to-many relation, read from the entity metadata.
     */
    override isToManyPath(path: string) : boolean {
        const { mainAlias } = this.queryBuilder.expressionMap;
        const index = path.lastIndexOf('.');

        if (!mainAlias || !mainAlias.hasMetadata) {
            return false;
        }

        const parent = findRelationPathMetadata(mainAlias.metadata, index === -1 ? '' : path.substring(0, index));
        const relation = parent ? parent.findRelationWithPropertyPath(path.substring(index + 1)) : undefined;

        return !!relation && (relation.isOneToMany || relation.isManyToMany);
    }

    /**
     * The key resolvers of this adapter render with its query builder:
     * the bound one, or the builder of a correlated `EXISTS`.
     */
    override keyContext(path = '') : TypeormKeyContext {
        return {
            ...super.keyContext(path),
            queryBuilder: this.queryBuilder,
        };
    }

    child(): this {
        const child = new FiltersAdapter(this.queryBuilder, this.relations);

        this.setChildAttributes(child);
        // children share the placeholder indexer, so they must also
        // share the namespace their placeholders are rendered with.
        child.paramNamespace = this.paramNamespace;

        return child as this;
    }

    override execute() {
        const [sql, params] = this.getQueryAndParameters();

        if (!(sql)) {
            return;
        }

        const parameters : Record<string, unknown> = {};

        for (const [i, param] of params.entries()) {
            parameters[`${this.paramNamespace}${i}`] = param;
        }

        // The builder may already carry an application-owned predicate
        // (for example a tenant or authorization scope). Rapiq filters
        // narrow that query; they must never replace its baseline WHERE.
        this.queryBuilder.andWhere(sql, parameters);
    }
}
