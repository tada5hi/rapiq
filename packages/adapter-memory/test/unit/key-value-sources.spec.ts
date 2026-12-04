/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, KeyValueGate, ObjectLiteral } from '@rapiq/core';
import {
    Aggregate,
    Aggregates,
    ErrorCode,
    Field,
    FieldOperator,
    Fields,
    Group,
    Groups,
    Query,
    Relation,
    Relations,
    Sort,
    Sorts,
    and,
    contains,
    elemMatch,
    eq,
    flatKeyValueMount,
    gt,
    inArray,
    isBaseError,
    nestedKeyValueMount,
    not,
} from '@rapiq/core';
import type { MemoryKeyValueSource, QueryVisitorOptions } from '../../src';
import {
    applyGroupedQuery,
    applyQuery,
    applyQueryAsync,
    compileFilters,
    compileQuery,
} from '../../src';

// -----------------------------------------------------------
// fixtures: tickets -> member -> team -> members, as typeorm's
// key-value-nested.db.spec.ts.

type Row = ObjectLiteral;

const settingRows : Row[] = [
    {
        memberId: 1,
        name: 'locale',
        value: 'de',
    },
    {
        memberId: 1,
        name: 'theme',
        value: 'dark',
    },
    {
        memberId: 2,
        name: 'locale',
        value: 'en',
    },
    {
        memberId: 3,
        name: 'locale',
        value: 'fr',
    },
];

const flagRows : Row[] = [
    {
        memberCode: 'a',
        name: 'badge',
        value: 'gold',
    },
    {
        memberCode: 'c',
        name: 'badge',
        value: 'silver',
    },
];

const noteRows : Row[] = [
    {
        ticketId: 1,
        name: 'priority',
        value: 'high',
    },
];

const encode = (operand: unknown) => (typeof operand === 'string' ? { value: operand } : undefined);

function settings(...paths: string[]) : MemoryKeyValueSource {
    return {
        rows: settingRows,
        foreignKey: 'memberId',
        mount: flatKeyValueMount(['locale', 'theme']),
        decode: (row) => row.value,
        encode,
        ...(paths.length > 0 ? { paths } : {}),
    };
}

// the parent key is not the primary one.
function flags(...paths: string[]) : MemoryKeyValueSource {
    return {
        rows: flagRows,
        parentKey: 'code',
        foreignKey: 'memberCode',
        mount: flatKeyValueMount(['badge']),
        decode: (row) => row.value,
        encode,
        ...(paths.length > 0 ? { paths } : {}),
    };
}

// served at the root of tickets.
const notes : MemoryKeyValueSource = {
    rows: noteRows,
    foreignKey: 'ticketId',
    mount: flatKeyValueMount(['priority']),
    decode: (row) => row.value,
    encode,
};

const member = (id: number, name: string, code: string) => ({
    id, 
    name, 
    code, 
});

function buildTeams() {
    return [
        {
            id: 1,
            name: 'red',
            members: [member(1, 'alice', 'a'), member(2, 'bob', 'b')],
        },
        {
            id: 2,
            name: 'blue',
            members: [member(3, 'carol', 'c')],
        },
    ];
}

function buildTickets() {
    const team = (id: number) => buildTeams().find((item) => item.id === id)!;

    return [
        {
            id: 1,
            title: 'one',
            member: { ...member(1, 'alice', 'a'), team: team(1) },
        },
        {
            id: 2,
            title: 'two',
            member: { ...member(2, 'bob', 'b'), team: team(1) },
        },
        {
            id: 3,
            title: 'three',
            member: { ...member(4, 'dave', 'd'), team: null },
        },
        {
            id: 4,
            title: 'four',
            member: null,
        },
    ];
}

const ticketSources = [
    notes,
    // one descriptor serves every path it lists.
    settings('member', 'member.team.members'),
    flags('member', 'member.team.members'),
];

const teamSources = [settings('members'), flags('members')];

function buildQuery(relations: string[], fields: (string | Field)[] = [], filters?: ICondition) : Query {
    return new Query({
        relations: new Relations(relations.map((name) => new Relation(name))),
        fields: new Fields(fields.map((field) => (typeof field === 'string' ? new Field(field) : field))),
        ...(filters ? { filters } : {}),
    } as ConstructorParameters<typeof Query>[0]);
}

function run(query: Query, data: ObjectLiteral[], options: QueryVisitorOptions = {}) : ObjectLiteral[] {
    return applyQuery(query, data, { keyValueSources: ticketSources, ...options }).data;
}

const titles = (data: ObjectLiteral[]) => data.map((item) => item.title);

function expectFeature(fn: () => unknown, feature: string) {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(isBaseError(error)).toBe(true);
    expect((error as { code?: string }).code).toEqual(ErrorCode.FEATURE_UNSUPPORTED);
    expect((error as { feature?: string }).feature).toEqual(feature);
}

function expectCode(fn: () => unknown, code: string) {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(isBaseError(error)).toBe(true);
    expect((error as { code?: string }).code).toEqual(code);
}

describe('src/key-value (key-value sources)', () => {
    describe('fields', () => {
        it('should mount every served name on the root and an included relation', () => {
            const data = run(buildQuery(['member']), buildTickets());
            const byTitle = (title: string) => data.find((item) => item.title === title)!;

            expect(byTitle('one').priority).toEqual('high');
            expect(byTitle('two').priority).toBeNull();
            expect(byTitle('one').member).toMatchObject({
                name: 'alice',
                locale: 'de',
                theme: 'dark',
                badge: 'gold',
            });
            expect(byTitle('two').member).toMatchObject({
                name: 'bob',
                locale: 'en',
                theme: null,
                badge: null,
            });
            expect(byTitle('three').member).toMatchObject({
                name: 'dave',
                locale: null,
                theme: null,
                badge: null,
            });

            // a missing to-one relation mounts nothing.
            expect(byTitle('four').member).toBeNull();
        });

        it('should load only the named of a narrowed relation', () => {
            const data = run(buildQuery(['member'], ['title', 'member.locale']), buildTickets());

            expect(data).toEqual([
                { title: 'one', member: { locale: 'de' } },
                { title: 'two', member: { locale: 'en' } },
                { title: 'three', member: { locale: null } },
                { title: 'four', member: null },
            ]);
        });

        it('should load no served name of a relation narrowed to columns', () => {
            const data = run(buildQuery(['member'], ['title', 'member.name']), buildTickets());

            expect(data).toEqual([
                { title: 'one', member: { name: 'alice' } },
                { title: 'two', member: { name: 'bob' } },
                { title: 'three', member: { name: 'dave' } },
                { title: 'four', member: null },
            ]);
        });

        it('should load only the requested served name next to a column of a relation', () => {
            const data = run(buildQuery(['member'], ['title', 'member.name', 'member.locale']), buildTickets());

            expect(data.slice(0, 2)).toEqual([
                { title: 'one', member: { name: 'alice', locale: 'de' } },
                { title: 'two', member: { name: 'bob', locale: 'en' } },
            ]);
        });

        it('should load a requested served name of a relation without an include', () => {
            const data = run(buildQuery([], ['title', 'member.badge']), buildTickets());

            expect(data[0]).toEqual({ title: 'one', member: { badge: 'gold' } });
            expect(data[1]).toEqual({ title: 'two', member: { badge: null } });
        });

        it('should subtract an excluded served name', () => {
            const data = run(buildQuery(['member'], [new Field('member.theme', FieldOperator.EXCLUDE)]), buildTickets());

            expect(data[0]!.member.locale).toEqual('de');
            expect(data[0]!.member).not.toHaveProperty('theme');
            expect(data[0]!.priority).toEqual('high');
        });

        it('should load no root name for column picks only', () => {
            const data = run(buildQuery([], ['title']), buildTickets());

            expect(data[0]).toEqual({ title: 'one' });
        });

        it('should load a requested root name next to a column', () => {
            const data = run(buildQuery([], ['title', 'priority']), buildTickets());

            expect(data.slice(0, 2)).toEqual([
                { title: 'one', priority: 'high' },
                { title: 'two', priority: null },
            ]);
        });

        it('should load nothing for a relation the query does not include', () => {
            const data = run(buildQuery([]), buildTickets());

            expect(data[0]!.priority).toEqual('high');
            expect(data[0]!.member).not.toHaveProperty('locale');
        });

        it('should mount the same owner at two paths, at depth three, on every element', () => {
            const data = run(buildQuery(['member', 'member.team', 'member.team.members']), buildTickets());
            const alice = data[0]!.member;

            expect(alice.locale).toEqual('de');
            expect(alice.team.members.map((item: ObjectLiteral) => [item.name, item.locale, item.badge])).toEqual([
                ['alice', 'de', 'gold'],
                ['bob', 'en', null],
            ]);

            // dave has no team.
            expect(data[2]!.member.team).toBeNull();
        });

        it('should narrow both paths', () => {
            const data = run(buildQuery(
                ['member', 'member.team', 'member.team.members'],
                ['title', 'member.badge', 'member.team.members.badge'],
            ), buildTickets());

            expect(data[0]).toEqual({
                title: 'one',
                member: {
                    badge: 'gold',
                    // the included team without picks of its own keeps its columns (#847).
                    team: {
                        id: 1,
                        name: 'red',
                        members: [{ badge: 'gold' }, { badge: null }],
                    },
                },
            });
        });

        it('should mount a served name on every element of a to-many relation', () => {
            const { data } = applyQuery(buildQuery(['members']), buildTeams(), { keyValueSources: teamSources });

            expect(data[0]!.members.map((item: ObjectLiteral) => item.locale)).toEqual(['de', 'en']);
            expect(data[1]!.members.map((item: ObjectLiteral) => item.badge)).toEqual(['silver']);
        });

        it('should never mutate the input records', () => {
            const tickets = buildTickets();
            const snapshot = JSON.parse(JSON.stringify(tickets));

            run(buildQuery(['member', 'member.team', 'member.team.members']), tickets);

            expect(tickets).toEqual(snapshot);
        });

        it('should mount through the projector of a single record', () => {
            const compiled = compileQuery(buildQuery(['member'], ['title', 'member.locale']), { keyValueSources: ticketSources });

            expect(compiled.projector!(buildTickets()[0]!)).toEqual({ title: 'one', member: { locale: 'de' } });
        });
    });

    describe('filters', () => {
        it('should filter on a served name of a relation joined for the filter only', () => {
            const data = run(buildQuery([], [], eq('member.locale', 'de')), buildTickets());

            expect(titles(data)).toEqual(['one']);
            expect(data[0]!.member).not.toHaveProperty('locale');
        });

        it('should negate a served name null-inclusively', () => {
            expect(titles(run(buildQuery([], [], not(eq('member.locale', 'de'))), buildTickets())))
                .toEqual(['two', 'three', 'four']);
        });

        it('should filter on a served name with a non-primary parent key', () => {
            expect(titles(run(buildQuery([], [], eq('member.badge', 'gold')), buildTickets()))).toEqual(['one']);
        });

        it('should filter on a served root name', () => {
            expect(titles(run(buildQuery([], [], eq('priority', 'high')), buildTickets()))).toEqual(['one']);
            expect(titles(run(buildQuery([], [], eq('priority', null)), buildTickets())))
                .toEqual(['two', 'three', 'four']);
        });

        it('should check null and not-null on the stored value', () => {
            expect(titles(run(buildQuery([], [], eq('member.theme', null)), buildTickets())))
                .toEqual(['two', 'three', 'four']);
            expect(titles(run(buildQuery([], [], not(eq('member.theme', null))), buildTickets())))
                .toEqual(['one']);
        });

        it('should treat a null member of in as a missing value', () => {
            expect(titles(run(buildQuery([], [], inArray('member.locale', ['en', null])), buildTickets())))
                .toEqual(['two', 'three', 'four']);
            expect(titles(run(buildQuery([], [], not(inArray('member.locale', ['en', null]))), buildTickets())))
                .toEqual(['one']);
            expect(titles(run(buildQuery([], [], inArray('member.locale', ['de', 'en'])), buildTickets())))
                .toEqual(['one', 'two']);
        });

        it('should fold the case of a string operand unless case-sensitive', () => {
            expect(titles(run(buildQuery([], [], eq('member.locale', 'DE')), buildTickets()))).toEqual(['one']);
            expect(titles(run(buildQuery([], [], eq('member.locale', 'DE')), buildTickets(), { caseSensitive: ['member.locale'] }))).toEqual([]);
        });

        it('should filter any element of a to-many relation', () => {
            const options = { keyValueSources: teamSources };
            const { data } = applyQuery(buildQuery(['members'], [], eq('members.locale', 'de')), buildTeams(), options);

            expect(data.map((item) => item.name)).toEqual(['red']);
            expect(data[0]!.members.map((item: ObjectLiteral) => item.name)).toEqual(['alice', 'bob']);

            // a negation reads like its column analog (alice is the only `de`).
            const negated = applyQuery(buildQuery([], [], not(eq('members.locale', 'de'))), buildTeams(), options);
            const column = applyQuery(buildQuery([], [], not(eq('members.name', 'alice'))), buildTeams(), options);

            expect(negated.data.map((item) => item.name)).toEqual(column.data.map((item) => item.name));
        });

        it('should apply the source and the operand conditions case-sensitively', () => {
            const rows = [
                {
                    ticketId: 1,
                    kind: 'internal',
                    name: 'priority',
                    value: 'high',
                    type: 'text',
                },
                {
                    ticketId: 2,
                    kind: 'INTERNAL',
                    name: 'priority',
                    value: 'high',
                    type: 'text',
                },
                {
                    ticketId: 3,
                    kind: 'internal',
                    name: 'priority',
                    value: 'high',
                    type: 'other',
                },
            ];
            const source : MemoryKeyValueSource = {
                rows,
                foreignKey: 'ticketId',
                condition: eq('kind', 'internal'),
                mount: flatKeyValueMount(['priority']),
                decode: (row) => row.value,
                encode: (operand) => (typeof operand === 'string' ? { value: operand, condition: eq('type', 'text') } : undefined),
            };

            const filtered = applyQuery(buildQuery([], [], eq('priority', 'high')), buildTickets(), { keyValueSources: [source] });

            expect(titles(filtered.data)).toEqual(['one']);

            // the source condition restricts the mounted rows as well.
            const loaded = applyQuery<ObjectLiteral>(buildQuery([]), buildTickets(), { keyValueSources: [source] });

            expect(loaded.data.map((item) => item.priority)).toEqual(['high', null, 'high', null]);
        });

        it('should refuse an operand the source does not encode', () => {
            expectCode(() => run(buildQuery([], [], eq('member.locale', 5)), buildTickets()), ErrorCode.KEY_VALUE_INVALID);
        });

        it('should refuse an operator without a key-value form', () => {
            for (const condition of [gt('member.locale', 'a'), contains('member.locale', 'd')]) {
                expectCode(() => run(buildQuery([], [], condition), buildTickets()), ErrorCode.OPERATOR_UNSUPPORTED);
            }
        });

        it('should refuse a served name inside an elemMatch interior', () => {
            expectFeature(() => applyQuery(
                buildQuery([], [], elemMatch('members', eq('locale', 'de'))),
                buildTeams(),
                { keyValueSources: teamSources },
            ), 'filters:key-value-elem-match');
        });

        it('should evaluate standalone filters with key-value sources', () => {
            const matches = compileFilters(and(eq('member.locale', 'de'), eq('priority', 'high')), { keyValueSources: ticketSources });

            expect(buildTickets().filter((item) => matches(item)).map((item) => item.title)).toEqual(['one']);
        });
    });

    describe('refusals', () => {
        it('should refuse a sort on a served name', () => {
            expectFeature(() => compileQuery(new Query({ sorts: new Sorts([new Sort('member.locale')]) }), { keyValueSources: ticketSources }), 'sorts:key-value');
        });

        it('should refuse a field gate reading a served name', () => {
            expectFeature(() => compileQuery(
                buildQuery(['member'], [new Field('member.name', undefined, eq('locale', 'de'))]),
                { keyValueSources: ticketSources },
            ), 'fields:condition-key-value');
        });

        it('should refuse grouping or aggregating a served name', () => {
            const lowering = (fn: string | undefined, field: string) => ({
                fn, 
                field, 
                args: [], 
            });

            expectFeature(() => applyGroupedQuery(new Query({ groups: new Groups([new Group({ name: 'priority', lowering: lowering(undefined, 'priority') })]) }), buildTickets(), { keyValueSources: ticketSources }), 'groups:key-value');

            expectFeature(() => applyGroupedQuery(new Query({ aggregates: new Aggregates([new Aggregate({ name: 'count', lowering: lowering('count', 'member.locale') })]) }), buildTickets(), { keyValueSources: ticketSources }), 'aggregates:key-value');
        });

        it('should filter a grouped read on a served name', () => {
            const { data } = applyGroupedQuery(new Query({
                aggregates: new Aggregates([new Aggregate({
                    name: 'count',
                    lowering: {
                        fn: 'count', 
                        field: undefined, 
                        args: [], 
                    },
                })]),
                filters: and(eq('member.locale', 'de')),
            }), buildTickets(), { keyValueSources: ticketSources });

            expect(data).toEqual([{ count: 1 }]);
        });

        it('should refuse two sources of one owner serving one name', () => {
            expectFeature(() => compileQuery(new Query(), { keyValueSources: [settings('member'), { ...flags('member'), mount: flatKeyValueMount(['locale']) }] }), 'key-value:overlap');

            // one name at two owners is no overlap.
            expect(() => compileQuery(new Query(), { keyValueSources: [settings(), settings('member')] })).not.toThrow();
            expect(() => compileQuery(new Query(), { keyValueSources: [settings('', 'member')] })).not.toThrow();

            // an overlap at one of several paths.
            expectFeature(() => compileQuery(new Query(), { keyValueSources: [settings('', 'member'), { ...flags('member'), mount: flatKeyValueMount(['locale']) }] }), 'key-value:overlap');
        });
    });

    describe('key-value relations', () => {
        const attributeRows : Row[] = [
            {
                ticketId: 1,
                name: 'department',
                value: 'sales',
            },
            {
                ticketId: 1,
                name: 'app.theme',
                value: 'dark',
            },
            {
                ticketId: 2,
                name: 'department',
                value: 'ops',
            },
        ];

        const attributes : MemoryKeyValueSource = {
            rows: attributeRows,
            foreignKey: 'ticketId',
            mount: nestedKeyValueMount('attributes'),
            decode: (row) => row.value,
            encode,
        };

        const options = { keyValueSources: [attributes] };
        const tickets = () : ObjectLiteral[] => buildTickets().slice(0, 3).map(({ id, title }) => ({ id, title }));

        const query = (fields: (string | Field)[] = [], keyValueGate?: KeyValueGate) => new Query({
            relations: new Relations([new Relation('attributes', keyValueGate)]),
            fields: new Fields(fields.map((field) => (typeof field === 'string' ? new Field(field) : field))),
        });

        it('should mount the whole map of an included relation', () => {
            const { data } = applyQuery(query(), tickets(), options);

            expect(data.map((item) => item.attributes)).toEqual([
                { department: 'sales', 'app.theme': 'dark' },
                { department: 'ops' },
                {},
            ]);
        });

        it('should load only the named keys', () => {
            const { data } = applyQuery(query(['id', 'attributes.app.theme']), tickets(), options);

            expect(data).toEqual([
                { id: 1, attributes: { 'app.theme': 'dark' } },
                { id: 2, attributes: {} },
                { id: 3, attributes: {} },
            ]);
        });

        it('should load a named key without an include, dots kept', () => {
            const { data } = applyQuery(new Query({ fields: new Fields([new Field('id'), new Field('attributes.app.theme')]) }), tickets(), options);

            expect(data).toEqual([
                { id: 1, attributes: { 'app.theme': 'dark' } },
                { id: 2, attributes: {} },
                { id: 3, attributes: {} },
            ]);
        });

        it('should drop an excluded key', () => {
            const { data } = applyQuery(
                query([new Field('attributes.department', FieldOperator.EXCLUDE)]),
                tickets(),
                options,
            );

            expect(data.map((item) => item.attributes)).toEqual([{ 'app.theme': 'dark' }, {}, {}]);
        });

        it('should filter on a key of the relation, dots kept', () => {
            const { data } = applyQuery(new Query({ filters: and(eq('attributes.app.theme', 'dark')) }), tickets(), options);

            expect(titles(data)).toEqual(['one']);
        });

        it('should apply a sync gate once per page', () => {
            const asked : string[][] = [];
            const gate : KeyValueGate = (keys) => {
                asked.push([...keys]);

                return keys.filter((key) => key !== 'attributes.department');
            };

            const { data } = applyQuery(query([], gate), tickets(), options);

            expect(asked).toEqual([['attributes.department', 'attributes.app.theme']]);
            expect(data.map((item) => item.attributes)).toEqual([{ 'app.theme': 'dark' }, {}, {}]);
        });

        it('should refuse an async gate in applyQuery and await it in applyQueryAsync', async () => {
            const gate : KeyValueGate = async (keys) => keys.filter((key) => key === 'attributes.department');

            expectFeature(() => applyQuery(query([], gate), tickets(), options), 'relations:key-value-async-gate');

            const { data } = await applyQueryAsync(query([], gate), tickets(), options);

            expect(data.map((item) => item.attributes)).toEqual([{ department: 'sales' }, { department: 'ops' }, {}]);
        });

        it('should await an async gate on an input map in applyQueryAsync', async () => {
            const gate : KeyValueGate = async (keys) => keys.filter((key) => key === 'attributes.a');
            const { data } = await applyQueryAsync(query([], gate), [{ id: 1, attributes: { a: 1, b: 2 } }]);

            expect(data).toEqual([{ id: 1, attributes: { a: 1 } }]);
        });
    });
});
