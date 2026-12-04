/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError, ITSELF } from '@rapiq/core';
import type { IKeyValueSourceRegistry, KeyValueResolved } from '@rapiq/core';
import type { TemporalKind } from '../../dialect';
import { ParamPlaceholderIndexer, escapeTableName, parseField } from '../../helpers';
import type { SqlKeyValueSource, SqlKeyValueSourceBase } from '../key-value';
import type { IRelationsAdapter } from '../relations';
import type { IFiltersAdapter, KeyValueSubquery, KeyValueTableRef } from './types';

export abstract class FiltersBaseAdapter<
    RelationsAdapter extends IRelationsAdapter = IRelationsAdapter,
> implements IFiltersAdapter {
    /**
     * where conditions
     *
     * e.g. ['"foo.bar" = "1"' ]
     */
    conditions: string[];

    params : unknown[];

    protected relations: RelationsAdapter;

    protected paramPlaceholderIndexer : ParamPlaceholderIndexer;

    protected fieldPrefix: string;

    protected keyValueSourceRegistry: IKeyValueSourceRegistry<SqlKeyValueSourceBase> | undefined;

    /**
     * Numbers the key-value subquery aliases; shared with children so
     * two subqueries of one statement never collide.
     */
    protected keyValueAliasIndexer : ParamPlaceholderIndexer;

    /**
     * Set on an adapter rendering conditions on a key-value table
     * (`createKeyValueTableAdapter`): fields are columns of that table.
     */
    protected keyValueTableRef : KeyValueTableRef | undefined;

    // -----------------------------------------------------------

    protected constructor(
        relations: RelationsAdapter,
    ) {
        this.conditions = [];
        this.params = [];

        this.relations = relations;

        this.paramPlaceholderIndexer = new ParamPlaceholderIndexer();
        this.keyValueAliasIndexer = new ParamPlaceholderIndexer();
        this.fieldPrefix = '';
    }

    // -----------------------------------------------------------

    clear() {
        this.conditions = [];
        this.params = [];

        this.paramPlaceholderIndexer.reset();
        this.keyValueAliasIndexer.reset();
        this.fieldPrefix = '';
    }

    // -----------------------------------------------------------

    protected abstract rootAlias() : string | undefined;

    protected abstract paramPlaceholder(index: number) : string;

    protected abstract escapeField(field: string) : string;

    abstract regexp(field: string, placeholder: string, ignoreCase: boolean) : string;

    /**
     * Build a modulo-equality condition. The universal SQL-92 default
     * (`mod(field, divisor) = remainder`); dialects without a matching
     * `MOD()` function override this (see `@rapiq/adapter-sql`'s
     * `FiltersAdapter`, which consults `DialectOptions.mod` and throws a
     * typed `filters:mod` refusal when the active dialect omits it).
     */
    mod(field: string, divisorPlaceholder: string, remainderPlaceholder: string) : string {
        return `mod(${field}, ${divisorPlaceholder}) = ${remainderPlaceholder}`;
    }

    /**
     * Apply the accumulated state to a backend target.
     * Fragment-emitting backends have nothing to apply.
     */
    execute(): void {}

    abstract child() : this;

    /**
     * Whether the dialect can build regular-expression conditions,
     * i.e. whether the `regex` operator is available. The anchored
     * operators render as LIKE regardless.
     */
    isRegexpSupported() : boolean {
        return true;
    }

    /**
     * Fold an expression for a case-insensitive equality comparison
     * (eq/ne/in/nin on strings). Dialects whose plain `=` already
     * compares case-insensitively return the input unchanged.
     */
    caseFold(input: string) : string {
        return `lower(${input})`;
    }

    /**
     * Fold an expression for a case-insensitive LIKE comparison
     * (the anchored operators). Defaults to the equality fold;
     * dialects whose LIKE already compares case-insensitively while
     * their `=` does not (sqlite) return the input unchanged, which
     * keeps the pattern prefix index-usable.
     */
    caseFoldLike(input: string) : string {
        return this.caseFold(input);
    }

    /**
     * Whether `[` has to be escaped in a LIKE pattern, i.e. whether it
     * opens a character range in this dialect (MSSQL).
     */
    isLikeBracketWildcard() : boolean {
        return false;
    }

    /** Convert a known non-string LIKE operand; default to implicit coercion. */
    castText(input: string, _field?: string) : string {
        return input;
    }

    /**
     * Whether equality comparisons on this field may case-fold at all.
     * Backends with column metadata override this to exempt non-string
     * columns — folding them is wasted work at best and a type error at
     * worst (e.g. `lower(integer)` on postgres).
     */
    isCaseFoldable(_field: string) : boolean {
        return true;
    }

    /**
     * Prepare an operand for binding against the field it is compared
     * to. The wire is untyped, so a value crosses it in whatever form
     * a query string can carry; a backend that knows the column's type
     * overrides this to bind the form that column actually stores
     * (a date literal rather than the client's ISO string, say), and
     * refuses an operand it cannot bind with a typed `AdapterError`
     * instead of letting the driver answer with a server error.
     *
     * Only equality and ordering operands pass through here: a LIKE
     * pattern or a modulo divisor is not compared against the column's
     * own domain.
     */
    bindValue(_field: string, value: unknown) : unknown {
        return value;
    }

    /**
     * How a column stores a temporal value. Standalone SQL has no column
     * metadata, so every column reads as a zone-less `datetime`. A pg
     * `timestamptz` column would then bucket in the session time zone:
     * backends with metadata override this, a standalone caller assigns
     * `adapter.filters.temporalKind` on the instance for such columns.
     */
    temporalKind(_field: string) : TemporalKind | undefined {
        return 'datetime';
    }

    /**
     * Whether a column holds numbers. Standalone SQL has no column
     * metadata, so every column may be summed; backends with metadata
     * override this so a non-numeric column is refused typed instead of
     * failing inside the database.
     */
    isNumeric(_field: string) : boolean {
        return true;
    }

    /**
     * Resolve a parsed field name to the identifier the database knows.
     * Backends with column metadata override this to map property names
     * to column names (e.g. `realmId` -> `realm_id`); the default is the
     * identity, matching schemaless SQL usage.
     *
     * @param name last path segment (property name)
     * @param relationPath dotted relation prefix, if any
     */
    resolveFieldName(name: string, _relationPath?: string) : string {
        return name;
    }

    // -----------------------------------------------------------

    where(field: string, operator: string, value?: unknown) {
        return this.whereRaw(
            `${this.buildField(field)} ${operator} ${this.buildParamPlaceholder()}`,
            value,
        );
    }

    whereRaw(sql: string, ...values: unknown[]) {
        this.conditions.push(sql);

        if (values) {
            this.params.push(...values);
        }

        return this;
    }

    // -----------------------------------------------------------

    buildParamPlaceholder() : string {
        return this.paramPlaceholder(this.paramPlaceholderIndexer.next());
    }

    buildParamsPlaceholders(input: unknown[]) : string[] {
        return input.map(
            (_) => this.paramPlaceholder(this.paramPlaceholderIndexer.next()),
        );
    }

    // -----------------------------------------------------------

    buildField(input: string) : string {
        let inputNormalized : string;

        if (this.fieldPrefix) {
            inputNormalized = this.fieldPrefix + input;
        } else {
            inputNormalized = input;
        }

        // the ITSELF marker references an array element itself —
        // a joined relation row is not a scalar column, so SQL has
        // no rendering for it (dialect JSON support may follow).
        if (inputNormalized.split('.').includes(ITSELF)) {
            throw AdapterError.featureUnsupported('filters:itself');
        }

        if (this.keyValueTableRef) {
            // a column of the key-value table: no relation path, no
            // root alias.
            const { table, alias } = this.keyValueTableRef;
            const column = this.escapeField(this.keyValueColumn(table, inputNormalized));

            return alias ? `${this.escapeField(alias)}.${column}` : column;
        }

        const output = parseField(
            inputNormalized,
            this.rootAlias(),
            (path) => this.relations.buildAlias(path),
            (path) => this.relations.isRelationPath(path),
        );

        if (output.relation) {
            this.relations.add(output.relation);
        }

        const name = this.resolveFieldName(output.name, output.relation);

        if (output.prefix) {
            return `${this.escapeField(output.prefix)}.${this.escapeField(name)}`;
        }

        return this.escapeField(name);
    }

    // -----------------------------------------------------------

    /**
     * @experimental
     */
    setKeyValueSourceRegistry(registry: IKeyValueSourceRegistry<SqlKeyValueSourceBase> | undefined) {
        this.keyValueSourceRegistry = registry;
    }

    /**
     * The table serving `field`: an undotted root name, a
     * `<relation>.<key>` of a nested mount, or `<scope>.<name>` of a
     * table owned by the relation path `<scope>`. A field of a
     * key-value scope (a column of the side table) is an ordinary
     * column. A served name of a flat mount inside an elemMatch
     * interior (a prefixed field) is refused with `featureUnsupported('filters:key-value-elem-match')`:
     * the interior binds every leaf to one element, which a correlated
     * `exists` per leaf cannot express.
     *
     * @experimental
     */
    resolveKeyValue(field: string) : KeyValueResolved<SqlKeyValueSourceBase> | undefined {
        if (!this.keyValueSourceRegistry || this.keyValueTableRef) {
            return undefined;
        }

        if (this.fieldPrefix) {
            // a key of a nested mount here traverses the served relation
            // itself, which the relations adapter refuses as a join.
            const resolved = this.keyValueSourceRegistry.resolve(this.fieldPrefix + field);

            if (resolved && typeof resolved.source.mount.relation === 'undefined') {
                throw AdapterError.featureUnsupported('filters:key-value-elem-match');
            }

            return undefined;
        }

        return this.keyValueSourceRegistry.resolve(field);
    }

    /**
     * A child adapter whose fields are columns of the key-value table
     * `table` (qualified by `alias`, bare without one): conditions
     * rendered into it address the side table, never the root, and a
     * served key in them is not routed to a key-value table again.
     * It shares the placeholder numbering of this adapter. The filter
     * `exists` and a key-value load (`KeyValueLoader.where`) render
     * into it.
     *
     * @experimental
     */
    createKeyValueTableAdapter(table: SqlKeyValueSourceBase, alias?: string) : this {
        const child = this.child();

        child.setKeyValueSourceRegistry(undefined);
        child.setFieldPrefix('');
        child.setKeyValueTableRef({ table, alias });

        return child;
    }

    /**
     * The scope of the correlated `exists` over the key-value table of
     * `resolved`: a fresh alias, the correlation `<kv>.<fk> =
     * <parent>.<parentKey>` and the backend's extra row conditions
     * already in place. The caller adds the table's `condition`, the
     * key equality and the operands, then renders `exists (select 1
     * from <from> where <conditions>)`. At the root the correlation
     * targets this adapter's own root alias, so a child rendering
     * inside another subquery binds to that subquery's root; in a
     * joined scope it targets that relation's alias (see
     * `buildKeyValueParentAlias()`).
     *
     * @experimental
     */
    buildKeyValueSubquery(resolved: KeyValueResolved<SqlKeyValueSourceBase>) : KeyValueSubquery {
        const { source: table, scope } = resolved;
        const parentAlias = this.buildKeyValueParentAlias(scope);
        const alias = `${parentAlias}_kv${this.keyValueAliasIndexer.next()}`;
        const adapter = this.createKeyValueTableAdapter(table, alias);

        const parentKey = this.resolveFieldName(table.parentKey || 'id', scope || undefined);
        const parent = `${this.escapeField(parentAlias)}.${this.escapeField(parentKey)}`;

        adapter.whereRaw(`${adapter.buildField(table.foreignKey)} = ${parent}`);

        this.applyKeyValueRowConditions(adapter, table, this.escapeField(alias));

        return {
            adapter,
            from: `${this.keyValueTableName(table)} ${this.escapeField(alias)}`,
        };
    }

    /**
     * The (unescaped) alias the key-value rows of `scope` correlate
     * on: the root alias for the root scope (`''`), otherwise the alias
     * of the relation path `scope`, which is registered as a join like
     * the relation of any relation field.
     *
     * @experimental
     */
    protected buildKeyValueParentAlias(scope: string) : string {
        if (scope.length > 0) {
            this.relations.add(scope);

            return this.relations.buildAlias(scope);
        }

        const rootAlias = this.rootAlias();

        if (!rootAlias) {
            // an unqualified parent key would bind to the key-value
            // table's own column inside the subquery.
            throw AdapterError.featureUnsupported('filters:key-value-without-root-alias');
        }

        return rootAlias;
    }

    /**
     * The escaped table name of a key-value table. Backends whose
     * descriptor addresses the table differently (an entity target)
     * override this.
     */
    protected keyValueTableName(table: SqlKeyValueSourceBase) : string {
        const name = (table as Partial<SqlKeyValueSource>).table;

        if (typeof name !== 'string') {
            throw AdapterError.featureUnsupported('filters:key-value-table-name');
        }

        return escapeTableName(name, (segment) => this.escapeField(segment));
    }

    /**
     * The database column name of a key-value table column. Plain SQL
     * descriptors name columns directly; backends with metadata
     * override this to map property names.
     */
    protected keyValueColumn(_table: SqlKeyValueSourceBase, column: string) : string {
        return column;
    }

    /**
     * Add further conditions on the key-value row inside the `exists`
     * to `scope` (`whereRaw`, placeholders from `scope`), for example
     * the soft-delete check or the single-table-inheritance
     * discriminator a backend with entity metadata applies. `alias` is
     * the escaped alias of the row.
     */
    protected applyKeyValueRowConditions(_scope: this, _table: SqlKeyValueSourceBase, _alias: string) : void {
        // plain SQL descriptors carry no row conditions of their own.
    }

    // -----------------------------------------------------------

    merge<
        T extends IFiltersAdapter,
    >(
        query: T,
        operator: 'and' | 'or' = 'and',
        isInverted : boolean = false,
    ) : this {
        if (query.conditions.length > 0) {
            let sql = query.conditions.join(` ${operator} `);

            // single conditions are atomic terms or already wrapped compounds;
            // a leading '(' says nothing about the whole expression
            // (e.g. '(a or b) or c'), so wrap by condition count.
            if (query.conditions.length > 1) {
                sql = `(${sql})`;
            }

            if (isInverted) {
                // group negation is the exact complement of the group
                // verdict (null-inclusive complement law). A bare
                // `not (…)` follows three-valued logic and drops rows
                // where the interior is UNKNOWN (null comparisons); the
                // CASE wrapper collapses UNKNOWN to false first and is
                // portable across all shipped dialects.
                sql = `case when ${sql} then 1 else 0 end = 0`;
            }

            this.conditions.push(sql);
            this.params.push(...query.params);
        }

        return this;
    }

    protected setChildAttributes<
        T extends FiltersBaseAdapter,
    >(child: T) : T {
        child.setFieldPrefix(this.fieldPrefix);
        child.setLastPlaceholderIndexer(this.paramPlaceholderIndexer);
        child.setKeyValueSourceRegistry(this.keyValueSourceRegistry);
        child.setKeyValueAliasIndexer(this.keyValueAliasIndexer);
        child.setKeyValueTableRef(this.keyValueTableRef);

        return child;
    }

    // -----------------------------------------------------------

    /**
     * @experimental
     */
    setKeyValueAliasIndexer(input: ParamPlaceholderIndexer) {
        this.keyValueAliasIndexer = input;
    }

    /**
     * @experimental
     */
    getKeyValueTableRef() : KeyValueTableRef | undefined {
        return this.keyValueTableRef;
    }

    /**
     * @experimental
     */
    setKeyValueTableRef(scope: KeyValueTableRef | undefined) {
        this.keyValueTableRef = scope;
    }

    // -----------------------------------------------------------

    setLastPlaceholderIndexer(input: ParamPlaceholderIndexer) {
        this.paramPlaceholderIndexer = input;
    }

    // -----------------------------------------------------------

    getFieldPrefix(): string {
        return this.fieldPrefix;
    }

    setFieldPrefix(prefix: string) {
        this.fieldPrefix = prefix;
    }

    // -----------------------------------------------------------

    getQuery(): string {
        return this.conditions.join(' and ');
    }

    getQueryAndParameters(): [string, unknown[]] {
        return [
            this.getQuery(),
            this.params,
        ];
    }
}
