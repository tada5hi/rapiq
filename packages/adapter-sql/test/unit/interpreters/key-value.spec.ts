/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition } from '@rapiq/core';
import {
    ErrorCode,
    and,
    defineQuery,
    elemMatch,
    eq,
    gt,
    inArray,
    isBaseError,
    mod,
    ne,
    nin,
    not,
    regex,
    size,
    startsWith,
} from '@rapiq/core';
import type { KeyTableResolverOptions } from '../../../src';
import { withKeyResolvers } from '../key-value/utils';
import {
    Adapter,
    FiltersAdapter,
    FiltersVisitor,
    RelationsAdapter,
    keyTableResolver,
    pg,
} from '../../../src';

const table : KeyTableResolverOptions = {
    table: 'user_attributes',
    foreignKey: 'user_id',
    condition: eq('kind', 'internal'),
    keys: ['clientId', 'tokenUrl'],
    decode: (row) => row.value,
    encode: (v) => (typeof v === 'string' || typeof v === 'number' ?
        { value: String(v), condition: eq('value_type', typeof v) } :
        undefined),
};

/**
 * `exists (...)` over the n-th key-value subquery: the table condition
 * (always case-sensitive: server-authored) and the name take the first
 * two placeholders from `start`.
 */
function kv(n: number, start: number, operands?: string) : string {
    const alias = `"user_kv${n}"`;

    return `exists (select 1 from "user_attributes" ${alias} ` +
        `where ${alias}."user_id" = "user"."id" ` +
        `and ${alias}."kind" = $${start} ` +
        `and ${alias}."name" = $${start + 1}` +
        `${operands ? ` and ${operands}` : ''})`;
}

/**
 * Only the value comparison follows the fold policy; the operand
 * condition is always case-sensitive.
 */
function folded(n: number, value: number, type: number) : string {
    return `(lower("user_kv${n}"."value") = lower($${value}) and "user_kv${n}"."value_type" = $${type})`;
}

/**
 * The presence check of a null filter: a row whose value is NULL reads as
 * null, as `decode` mounts it, so only a non-null value counts as present.
 */
function present(n: number) : string {
    return `"user_kv${n}"."value" is not null`;
}

function plain(n: number, value: number, type: number) : string {
    return `("user_kv${n}"."value" = $${value} and "user_kv${n}"."value_type" = $${type})`;
}

function expectAdapterError(fn: () => unknown, code: string) {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(isBaseError(error)).toBe(true);
    expect((error as { code?: string }).code).toEqual(code);
}

describe('key-value table filters', () => {
    let adapter : FiltersAdapter;
    let visitor : FiltersVisitor;

    const render = (condition: ICondition, caseSensitive?: boolean) => {
        visitor = new FiltersVisitor(adapter, { caseSensitive });
        visitor.visitFilter(condition);

        return adapter.getQueryAndParameters();
    };

    beforeEach(() => {
        adapter = withKeyResolvers(new FiltersAdapter(new RelationsAdapter(), {
            ...pg,
            rootAlias: 'user',
        }), [table].map((item) => keyTableResolver(item)));
    });

    it('renders eq as a correlated exists', () => {
        expect(render(eq('clientId', 'a'))).toEqual([
            'exists (select 1 from "user_attributes" "user_kv1" ' +
            'where "user_kv1"."user_id" = "user"."id" ' +
            'and "user_kv1"."kind" = $1 ' +
            'and "user_kv1"."name" = $2 ' +
            'and (lower("user_kv1"."value") = lower($3) and "user_kv1"."value_type" = $4))',
            ['internal', 'clientId', 'a', 'string'],
        ]);
    });

    it('renders a null descriptor or operand equality as is null', () => {
        adapter = withKeyResolvers(new FiltersAdapter(new RelationsAdapter(), {
            ...pg,
            rootAlias: 'user',
        }), [{
            ...table,
            condition: and(eq('kind', 'internal'), eq('deleted_at', null)),
            encode: (v: unknown) => ({ value: String(v), condition: eq('discriminator', null) }),
        }].map((item) => keyTableResolver(item)));

        expect(render(eq('clientId', 'a'), true)).toEqual([
            'exists (select 1 from "user_attributes" "user_kv1" ' +
            'where "user_kv1"."user_id" = "user"."id" ' +
            'and ("user_kv1"."kind" = $1 and "user_kv1"."deleted_at" is null) ' +
            'and "user_kv1"."name" = $2 ' +
            'and ("user_kv1"."value" = $3 and "user_kv1"."discriminator" is null))',
            ['internal', 'clientId', 'a'],
        ]);
    });

    it('does not fold when the key is case-sensitive', () => {
        const [sql] = render(eq('clientId', 'a'), true);

        expect(sql).not.toContain('lower(');
        expect(sql).toEqual(kv(1, 1, plain(1, 3, 4)));
    });

    it('does not fold a non-string operand', () => {
        expect(render(eq('clientId', 1))).toEqual([
            kv(1, 1, plain(1, 3, 4)),
            ['internal', 'clientId', '1', 'number'],
        ]);
    });

    it('renders ne as not exists', () => {
        const [sql, params] = render(ne('clientId', 'a'));

        expect(sql.startsWith('not exists (')).toBe(true);
        expect(sql).toEqual(`not ${kv(1, 1, folded(1, 3, 4))}`);
        expect(params).toEqual(['internal', 'clientId', 'a', 'string']);
    });

    it('renders in as one exists with or-ed operands', () => {
        expect(render(inArray('clientId', ['a', 1]))).toEqual([
            kv(1, 1, `(${folded(1, 3, 4)} or ${plain(1, 5, 6)})`),
            ['internal', 'clientId', 'a', 'string', '1', 'number'],
        ]);
    });

    it('renders in with null as exists or not exists', () => {
        expect(render(inArray('clientId', ['a', null]))).toEqual([
            `(${kv(1, 1, folded(1, 3, 4))} or not ${kv(2, 5, present(2))})`,
            ['internal', 'clientId', 'a', 'string', 'internal', 'clientId'],
        ]);
    });

    it('renders nin as the complement of in', () => {
        expect(render(nin('clientId', ['a', 1]))).toEqual([
            `not ${kv(1, 1, `(${folded(1, 3, 4)} or ${plain(1, 5, 6)})`)}`,
            ['internal', 'clientId', 'a', 'string', '1', 'number'],
        ]);
    });

    it('renders nin with null as not exists and exists', () => {
        expect(render(nin('clientId', ['a', null]))).toEqual([
            `(not ${kv(1, 1, folded(1, 3, 4))} and ${kv(2, 5, present(2))})`,
            ['internal', 'clientId', 'a', 'string', 'internal', 'clientId'],
        ]);
    });

    it('renders is null as not exists of a non-null value', () => {
        expect(render(eq('clientId', null))).toEqual([
            `not ${kv(1, 1, present(1))}`,
            ['internal', 'clientId'],
        ]);
    });

    it('renders is not null as exists of a non-null value', () => {
        expect(render(not(eq('clientId', null)))).toEqual([
            kv(1, 1, present(1)),
            ['internal', 'clientId'],
        ]);

        adapter.clear();

        expect(render(ne('clientId', null))).toEqual([
            kv(1, 1, present(1)),
            ['internal', 'clientId'],
        ]);
    });

    it('renders two served keys as two exists', () => {
        expect(render(and(eq('clientId', 'a'), eq('tokenUrl', 'b')))).toEqual([
            `(${kv(1, 1, folded(1, 3, 4))} and ${kv(2, 5, folded(2, 7, 8))})`,
            ['internal', 'clientId', 'a', 'string', 'internal', 'tokenUrl', 'b', 'string'],
        ]);
    });

    it('negates a group with a served key through the case wrapper', () => {
        expect(render(not(and(eq('clientId', 'a'), eq('age', 1))))).toEqual([
            `case when (${kv(1, 1, folded(1, 3, 4))} and "user"."age" = $5) then 1 else 0 end = 0`,
            ['internal', 'clientId', 'a', 'string', 1],
        ]);
    });

    it('renders a dotted key as an ordinary column', () => {
        const [sql, params] = render(eq('realm.clientId', 'a'));

        expect(sql).not.toContain('exists');
        expect(sql).toEqual('lower("r5_realm"."clientId") = lower($1)');
        expect(params).toEqual(['a']);
    });

    it.each([
        ['gt', gt('clientId', 1)],
        ['startsWith', startsWith('clientId', 'a')],
        ['regex', regex('clientId', '^a')],
        ['mod', mod('clientId', 2, 0)],
        ['elemMatch', elemMatch('clientId', eq('name', 'a'))],
        ['size', size('clientId', 1)],
    ])('refuses %s on a served key', (_, condition) => {
        expectAdapterError(() => render(condition), ErrorCode.OPERATOR_UNSUPPORTED);

        try {
            render(condition);
        } catch (e) {
            expect((e as Error).message).toContain('clientId');
        }
    });

    it('refuses an operand the table cannot encode', () => {
        expectAdapterError(() => render(eq('clientId', true)), ErrorCode.KEY_VALUE_INVALID);
    });

    it('folds per operand, not per subquery', () => {
        adapter = withKeyResolvers(new FiltersAdapter(new RelationsAdapter(), {
            ...pg,
            rootAlias: 'user',
        }), [{
            ...table,
            condition: undefined,
            encode: (v: unknown) => ({ value: typeof v === 'boolean' ? String(v).toUpperCase() : String(v) }),
        }].map((item) => keyTableResolver(item)));

        expect(render(inArray('clientId', ['a', true]))).toEqual([
            'exists (select 1 from "user_attributes" "user_kv1" ' +
            'where "user_kv1"."user_id" = "user"."id" ' +
            'and "user_kv1"."name" = $1 ' +
            'and (lower("user_kv1"."value") = lower($2) or "user_kv1"."value" = $3))',
            ['clientId', 'a', 'TRUE'],
        ]);
    });

    it('compares a filter column exactly and keeps the null check on the value column', () => {
        adapter = withKeyResolvers(new FiltersAdapter(new RelationsAdapter(), {
            ...pg,
            rootAlias: 'user',
        }), [{
            ...table,
            condition: undefined,
            filterColumn: 'value_hash',
            encode: (v: unknown) => ({ value: `h:${String(v).toLowerCase()}`, fold: false }),
        }].map((item) => keyTableResolver(item)));

        expect(render(inArray('clientId', ['A', null]))).toEqual([
            '(exists (select 1 from "user_attributes" "user_kv1" ' +
            'where "user_kv1"."user_id" = "user"."id" ' +
            'and "user_kv1"."name" = $1 ' +
            'and "user_kv1"."value_hash" = $2 and "user_kv1"."value" is not null) or not exists (select 1 from "user_attributes" "user_kv2" ' +
            'where "user_kv2"."user_id" = "user"."id" ' +
            'and "user_kv2"."name" = $3 ' +
            'and "user_kv2"."value" is not null))',
            ['clientId', 'h:a', 'clientId'],
        ]);
    });

    it('never folds on behalf of an operand encode marks fold: true', () => {
        const renderFresh = (condition: ICondition, caseSensitive?: boolean) => {
            adapter = withKeyResolvers(new FiltersAdapter(new RelationsAdapter(), {
                ...pg,
                rootAlias: 'user',
            }), [{
                ...table,
                condition: undefined,
                encode: (v: unknown) => ({ value: String(v), fold: true }),
            }].map((item) => keyTableResolver(item)));

            return render(condition, caseSensitive)[0];
        };

        expect(renderFresh(eq('clientId', 'a'))).toContain('lower("user_kv1"."value") = lower($2)');
        expect(renderFresh(eq('clientId', 1))).not.toContain('lower(');
        expect(renderFresh(eq('clientId', 'a'), true)).not.toContain('lower(');
    });

    it('ors the stored forms of one operand inside one exists', () => {
        adapter = withKeyResolvers(new FiltersAdapter(new RelationsAdapter(), {
            ...pg,
            rootAlias: 'user',
        }), [{
            ...table,
            condition: undefined,
            encode: (v: unknown) => [
                { value: String(v), condition: inArray('value_type', ['string', 'legacy']) },
                { value: JSON.stringify(v), condition: eq('value_type', 'legacy') },
            ],
        }].map((item) => keyTableResolver(item)));

        expect(render(ne('clientId', 'a'), true)).toEqual([
            'not exists (select 1 from "user_attributes" "user_kv1" ' +
            'where "user_kv1"."user_id" = "user"."id" ' +
            'and "user_kv1"."name" = $1 ' +
            'and (("user_kv1"."value" = $2 and "user_kv1"."value_type" in($3, $4)) ' +
            'or ("user_kv1"."value" = $5 and "user_kv1"."value_type" = $6)))',
            ['clientId', 'a', 'string', 'legacy', '"a"', 'legacy'],
        ]);
    });

    it('refuses a served key without a root alias', () => {
        adapter = withKeyResolvers(new FiltersAdapter(new RelationsAdapter(), { ...pg }), [table].map((item) => keyTableResolver(item)));

        let error : unknown;

        try {
            render(eq('clientId', 'a'));
        } catch (e) {
            error = e;
        }

        expect(isBaseError(error)).toBe(true);
        expect((error as { code?: string }).code).toEqual(ErrorCode.FEATURE_UNSUPPORTED);
        expect((error as { feature?: string }).feature).toEqual('filters:key-value-without-root-alias');
    });

    it('escapes a schema-qualified table per segment', () => {
        adapter = withKeyResolvers(new FiltersAdapter(new RelationsAdapter(), {
            ...pg,
            rootAlias: 'user',
        }), [{ ...table, table: 'public.user_attributes' }].map((item) => keyTableResolver(item)));

        const [sql] = render(eq('clientId', null));

        expect(sql).toEqual(`not ${kv(1, 1, present(1)).replace('"user_attributes"', '"public"."user_attributes"')}`);
    });

    it('keeps namespacing through child adapters', () => {
        const child = adapter.child();
        const childVisitor = new FiltersVisitor(child);

        eq('age', 1).accept(new FiltersVisitor(adapter));
        eq('clientId', 'a').accept(childVisitor);
        adapter.merge(child);

        expect(adapter.getQueryAndParameters()).toEqual([
            `"user"."age" = $1 and ${kv(1, 2, folded(1, 4, 5))}`,
            [1, 'internal', 'clientId', 'a', 'string'],
        ]);
    });
});

describe('key-value table filters through the root adapter', () => {
    it('hands keyResolvers to the filters adapter', () => {
        const adapter = new Adapter({
            ...pg,
            rootAlias: 'user',
            keyResolvers: { user: [table].map((item) => keyTableResolver(item)) },
            schema: 'user',
        });

        const output = adapter.execute(defineQuery({ filters: eq('clientId', 'a') }));

        expect(output.where).toEqual(kv(1, 1, folded(1, 3, 4)));
        expect(output.params).toEqual(['internal', 'clientId', 'a', 'string']);
    });
});
