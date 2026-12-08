/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, ObjectLiteral } from '@rapiq/core';
import {
    Aggregate,
    Aggregates,
    ErrorCode,
    Field,
    FieldOperator,
    Fields,
    Group,
    Groups,
    ITSELF,
    Query,
    Relation,
    Relations,
    SchemaRegistry,
    Sort,
    Sorts,
    and,
    contains,
    defineComputedKey,
    defineKeyResolvers,
    defineSchema,
    elemMatch,
    eq,
    gt,
    inArray,
    isBaseError,
    not,
    startsWith,
} from '@rapiq/core';
import type { KeyRowsResolverOptions, QueryVisitorOptions } from '../../../src';
import {
    applyGroupedQuery,
    applyQuery,
    compileFilters,
    compileQuery,
    keyRowsResolver,
} from '../../../src';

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

function settings() : KeyRowsResolverOptions {
    return {
        rows: settingRows,
        foreignKey: 'memberId',
        keys: ['locale', 'theme'],
        encode,
    };
}

// the reference is not the primary key.
function flags() : KeyRowsResolverOptions {
    return {
        rows: flagRows,
        reference: 'code',
        foreignKey: 'memberCode',
        keys: ['badge'],
        encode,
    };
}

// served at the root of tickets.
const notes : KeyRowsResolverOptions = {
    rows: noteRows,
    foreignKey: 'ticketId',
    keys: ['priority'],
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

/**
 * The schema of the root records and the registry of every schema a
 * query reaches: a ticket's member, the member's team, its members.
 */
function schemaOptions(schema: 'ticket' | 'team') : { schema: string, registry: SchemaRegistry } {
    const registry = new SchemaRegistry();

    registry.add(defineSchema({ name: 'ticket' }));
    registry.add(defineSchema({ name: 'member' }));
    registry.add(defineSchema({ name: 'team', schemaMapping: { members: 'member' } }));

    return { schema, registry };
}

// a resolver of the member records serves every member a query reaches.
const memberResolvers = () => [keyRowsResolver(settings()), keyRowsResolver(flags())];

const ticketResolvers = () => defineKeyResolvers({ ticket: [keyRowsResolver(notes)], member: memberResolvers() });

const ticketOptions = () => ({ keyResolvers: ticketResolvers(), ...schemaOptions('ticket') });

const teamOptions = () => ({ keyResolvers: defineKeyResolvers({ member: memberResolvers() }), ...schemaOptions('team') });

function buildQuery(relations: string[], fields: (string | Field)[] = [], filters?: ICondition) : Query {
    return new Query({
        relations: new Relations(relations.map((name) => new Relation(name))),
        fields: new Fields(fields.map((field) => (typeof field === 'string' ? new Field(field) : field))),
        ...(filters ? { filters: and(filters) } : {}),
    });
}

function run(query: Query, data: ObjectLiteral[], options: QueryVisitorOptions = {}) : ObjectLiteral[] {
    return applyQuery(query, data, { ...ticketOptions(), ...options }).data;
}

const titles = (data: ObjectLiteral[]) => data.map((item) => item.title);

function expectFeature(fn: () => unknown, feature: string, path?: string[]) {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(isBaseError(error)).toBe(true);
    expect((error as { code?: string }).code).toEqual(ErrorCode.FEATURE_UNSUPPORTED);
    expect((error as { feature?: string }).feature).toEqual(feature);

    // a key the request named: traced, so it is answered with a 400.
    if (path) {
        expect((error as { issues?: unknown[] }).issues).toEqual([expect.objectContaining({
            code: ErrorCode.FEATURE_UNSUPPORTED,
            path,
            meta: { parameter: feature.substring(0, feature.indexOf(':')) },
        })]);
    }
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

describe('src/key-value (keyRowsResolver)', () => {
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
            const { data } = applyQuery(buildQuery(['members']), buildTeams(), teamOptions());

            expect(data[0]!.members.map((item: ObjectLiteral) => item.locale)).toEqual(['de', 'en']);
            expect(data[1]!.members.map((item: ObjectLiteral) => item.badge)).toEqual(['silver']);
        });

        it('should never mutate the input records', () => {
            const tickets = buildTickets();
            const snapshot = JSON.parse(JSON.stringify(tickets));

            run(buildQuery(['member', 'member.team', 'member.team.members']), tickets);

            expect(tickets).toEqual(snapshot);
        });

        it('should mount a record reached through two paths by the read of each', () => {
            const alice = member(1, 'alice', 'a');
            const tickets = [{
                id: 1,
                title: 'one',
                member: alice,
            }];

            // the same object is the ticket's member and a member of its team.
            Object.assign(alice, {
                team: {
                    id: 1, 
                    name: 'red', 
                    members: [alice, member(2, 'bob', 'b')], 
                }, 
            });

            const attributeRows = [
                {
                    memberId: 1,
                    name: 'a',
                    value: 'x',
                },
                {
                    memberId: 1,
                    name: 'b',
                    value: 'y',
                },
            ];
            const { data } = applyQuery(
                buildQuery(
                    ['member', 'member.team', 'member.team.members'],
                    ['title', 'member.locale', 'member.attributes.a', 'member.team.members.badge', 'member.team.members.attributes.b'],
                ),
                tickets,
                {
                    ...ticketOptions(),
                    keyResolvers: defineKeyResolvers({
                        member: [
                            ...memberResolvers(),
                            keyRowsResolver({
                                rows: attributeRows,
                                foreignKey: 'memberId',
                                prefix: 'attributes',
                            }),
                        ],
                    }),
                },
            );

            expect(data).toEqual([{
                title: 'one',
                member: {
                    locale: 'de',
                    attributes: { a: 'x' },
                    team: {
                        id: 1,
                        name: 'red',
                        members: [
                            { badge: 'gold', attributes: { b: 'y' } },
                            { badge: null, attributes: {} },
                        ],
                    },
                },
            }]);

            // the shared input object is never written to.
            expect(alice).not.toHaveProperty('locale');
            expect(alice).not.toHaveProperty('attributes');
        });

        it('should mount through the projector of a single record', () => {
            const compiled = compileQuery(buildQuery(['member'], ['title', 'member.locale']), ticketOptions());

            expect(compiled.projector!(buildTickets()[0]!)).toEqual({ title: 'one', member: { locale: 'de' } });
        });

        it('should decode a row', () => {
            const { data } = applyQuery(buildQuery([], ['title', 'priority']), buildTickets(), { keyResolvers: { ticket: [keyRowsResolver({ ...notes, decode: (row) => `${row.value}!` })] }, ...schemaOptions('ticket') });

            expect(data[0]).toEqual({ title: 'one', priority: 'high!' });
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

        it('should filter on a served name with a non-primary reference', () => {
            expect(titles(run(buildQuery([], [], eq('member.badge', 'gold')), buildTickets()))).toEqual(['one']);
        });

        it('should filter and mount through a reference of an embedded, read by its path', () => {
            const resolver = keyRowsResolver({
                keys: ['tier'],
                rows: [{
                    badgeId: 'b1',
                    name: 'tier',
                    value: 'gold',
                }],
                foreignKey: 'badgeId',
                reference: 'identity.id',
            });
            const query = new Query({
                fields: new Fields([new Field('tier')]),
                filters: and(eq('tier', 'gold')),
            });
            const badges = [{ identity: { id: 'b1' } }, { identity: { id: 'b2' } }];

            expect(applyQuery(query, badges, { keyResolvers: { badge: [resolver] }, schema: 'badge' }).data).toEqual([{ tier: 'gold' }]);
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
            const options = teamOptions();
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
            const resolver = () => keyRowsResolver({
                rows,
                foreignKey: 'ticketId',
                condition: eq('kind', 'internal'),
                keys: ['priority'],
                encode: (operand) => (typeof operand === 'string' ? { value: operand, condition: eq('type', 'text') } : undefined),
            });

            const options = () => ({ keyResolvers: { ticket: [resolver()] }, ...schemaOptions('ticket') });
            const filtered = applyQuery(buildQuery([], [], eq('priority', 'high')), buildTickets(), options());

            expect(titles(filtered.data)).toEqual(['one']);

            // the source condition restricts the mounted rows as well.
            const loaded = applyQuery<ObjectLiteral>(buildQuery([]), buildTickets(), options());

            expect(loaded.data.map((item) => item.priority)).toEqual(['high', null, 'high', null]);
        });

        it('should compare the filter column exactly and keep the null check and the mount on the value column', () => {
            const rows = [
                {
                    ticketId: 1,
                    name: 'priority',
                    value: 'High',
                    hash: 'h:high',
                },
                {
                    ticketId: 2,
                    name: 'priority',
                    value: 'low',
                    hash: 'H:LOW',
                },
                {
                    ticketId: 3,
                    name: 'priority',
                    value: null,
                    hash: 'h:',
                },
            ];
            const options = () => ({
                keyResolvers: {
                    ticket: [keyRowsResolver({
                        rows,
                        foreignKey: 'ticketId',
                        keys: ['priority'],
                        filterColumn: 'hash',
                        encode: (operand) => ({ value: `h:${String(operand).toLowerCase()}`, fold: false }),
                    })],
                },
                ...schemaOptions('ticket'),
            });

            // the hash is compared exactly: `H:LOW` matches no `h:low`.
            expect(titles(applyQuery(buildQuery([], [], eq('priority', 'HIGH')), buildTickets(), options()).data)).toEqual(['one']);
            expect(titles(applyQuery(buildQuery([], [], eq('priority', 'low')), buildTickets(), options()).data)).toEqual([]);
            // a null value is missing, whatever its hash holds: `h:` is
            // the digest of '' and still matches no operand.
            expect(titles(applyQuery(buildQuery([], [], eq('priority', null)), buildTickets(), options()).data))
                .toEqual(['three', 'four']);
            expect(titles(applyQuery(buildQuery([], [], eq('priority', '')), buildTickets(), options()).data)).toEqual([]);

            // a null filter column matches no operand, one encoded as null
            // included: `= NULL` matches nothing in SQL.
            const nullHash = () => ({
                keyResolvers: {
                    ticket: [keyRowsResolver({
                        rows: [{
                            ticketId: 1,
                            name: 'priority',
                            value: 'high',
                            hash: null,
                        }],
                        foreignKey: 'ticketId',
                        keys: ['priority'],
                        filterColumn: 'hash',
                        encode: () => ({ value: null }),
                    })],
                },
                ...schemaOptions('ticket'),
            });

            expect(titles(applyQuery(buildQuery([], [], eq('priority', 'high')), buildTickets(), nullHash()).data)).toEqual([]);

            const loaded = applyQuery<ObjectLiteral>(buildQuery([]), buildTickets(), options());

            expect(loaded.data.map((item) => item.priority)).toEqual(['High', 'low', null, null]);
        });

        it('should match a row holding any stored form of an operand', () => {
            const rows = [
                {
                    ticketId: 1,
                    name: 'priority',
                    value: 'high',
                    type: 'string',
                },
                {
                    ticketId: 2,
                    name: 'priority',
                    value: '"high"',
                    type: 'legacy',
                },
                {
                    ticketId: 3,
                    name: 'priority',
                    value: '"high"',
                    type: 'string',
                },
            ];
            const options = () => ({
                keyResolvers: {
                    ticket: [keyRowsResolver({
                        rows,
                        foreignKey: 'ticketId',
                        keys: ['priority'],
                        encode: (operand) => [
                            { value: String(operand), condition: inArray('type', ['string', 'legacy']) },
                            { value: JSON.stringify(operand), condition: eq('type', 'legacy') },
                        ],
                    })],
                },
                ...schemaOptions('ticket'),
            });

            expect(titles(applyQuery(buildQuery([], [], eq('priority', 'high')), buildTickets(), options()).data)).toEqual(['one', 'two']);
            expect(titles(applyQuery(buildQuery([], [], not(eq('priority', 'high'))), buildTickets(), options()).data))
                .toEqual(['three', 'four']);
        });

        it('should refuse an operand the source does not encode', () => {
            expectCode(() => run(buildQuery([], [], eq('member.locale', 5)), buildTickets()), ErrorCode.KEY_VALUE_INVALID);
        });

        it('should refuse an operator without a key-value form', () => {
            for (const condition of [gt('member.locale', 'a'), contains('member.locale', 'd')]) {
                expectCode(() => run(buildQuery([], [], condition), buildTickets()), ErrorCode.OPERATOR_UNSUPPORTED);
            }
        });

        it('should refuse a served name inside an elemMatch interior, traced at the key', () => {
            expectFeature(() => applyQuery(
                buildQuery([], [], elemMatch('members', eq('locale', 'de'))),
                buildTeams(),
                teamOptions(),
            ), 'filters:key-resolver-elem-match', ['members', 'locale']);
        });

        it('should read the rows when the query runs, for its filters and mounts alike', () => {
            const rows : Row[] = [{
                memberId: 1,
                name: 'locale',
                value: 'de',
            }];
            const resolver = keyRowsResolver({
                rows,
                foreignKey: 'memberId',
                keys: ['locale'],
                encode,
            });
            const options = () => ({ keyResolvers: { member: [resolver] }, ...schemaOptions('ticket') });
            const compiled = compileQuery(buildQuery(['member'], ['title', 'member.locale'], eq('member.locale', 'en')), options());

            expect(compiled.apply(buildTickets()).data).toEqual([]);

            rows.push({
                memberId: 2,
                name: 'locale',
                value: 'en',
            });

            expect(compiled.apply(buildTickets()).data).toEqual([{ title: 'two', member: { locale: 'en' } }]);
            expect(compiled.matches(buildTickets()[1])).toBe(true);

            const matches = compileFilters(eq('member.locale', 'fr'), options());

            rows.push({
                memberId: 4,
                name: 'locale',
                value: 'fr',
            });

            expect(titles(buildTickets().filter((item) => matches(item)))).toEqual(['three']);
        });

        it('should compare a stored number in its encoded form', () => {
            const resolver = keyRowsResolver({
                rows: [
                    {
                        memberId: 1,
                        name: 'age',
                        value: 30,
                    },
                    {
                        memberId: 2,
                        name: 'age',
                        value: '31',
                    },
                ],
                foreignKey: 'memberId',
                keys: ['age'],
            });
            const select = (condition: ICondition) => titles(
                applyQuery(buildQuery([], [], condition), buildTickets(), { keyResolvers: { member: [resolver] }, ...schemaOptions('ticket') }).data,
            );

            expect(select(eq('member.age', 30))).toEqual(['one']);
            expect(select(eq('member.age', '30'))).toEqual(['one']);
            expect(select(inArray('member.age', [30, 31]))).toEqual(['one', 'two']);
            expect(select(not(eq('member.age', 30)))).toEqual(['two', 'three', 'four']);
        });

        it('should evaluate standalone filters with key resolvers', () => {
            const matches = compileFilters(and(eq('member.locale', 'de'), eq('priority', 'high')), ticketOptions());

            expect(buildTickets().filter((item) => matches(item)).map((item) => item.title)).toEqual(['one']);
        });
    });

    describe('refusals', () => {
        it('should refuse a sort on a served name', () => {
            expectFeature(() => compileQuery(new Query({ sorts: new Sorts([new Sort('member.locale')]) }), ticketOptions()), 'sorts:key-resolver');
        });

        it('should refuse a field condition reading a served name', () => {
            expectFeature(() => compileQuery(
                buildQuery(['member'], [new Field('member.name', undefined, eq('locale', 'de'))]),
                ticketOptions(),
            ), 'fields:condition-key-resolver');
        });

        it('should refuse grouping or aggregating a served name', () => {
            const lowering = (fn: string | undefined, field: string) => ({
                fn,
                field,
                args: [],
            });

            expectFeature(() => applyGroupedQuery(new Query({ groups: new Groups([new Group({ name: 'priority', lowering: lowering(undefined, 'priority') })]) }), buildTickets(), ticketOptions()), 'groups:key-resolver');

            expectFeature(() => applyGroupedQuery(new Query({ aggregates: new Aggregates([new Aggregate({ name: 'count', lowering: lowering('count', 'member.locale') })]) }), buildTickets(), ticketOptions()), 'aggregates:key-resolver');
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
            }), buildTickets(), ticketOptions());

            expect(data).toEqual([{ count: 1 }]);
        });

        it('should refuse two resolvers of one schema serving one name', () => {
            const overlap = () => keyRowsResolver({ ...flags(), keys: ['locale'] });

            expectFeature(() => compileQuery(new Query(), {
                keyResolvers: { member: [keyRowsResolver(settings()), overlap()] },
                schema: 'ticket',
            }), 'key-value:overlap');

            // one name of two schemas is no overlap.
            expect(() => compileQuery(new Query(), {
                keyResolvers: { ticket: [keyRowsResolver(settings())], member: [overlap()] },
                schema: 'ticket',
            })).not.toThrow();
        });

        it('should refuse a generic resolver serving a name of a key rows resolver by its own id, naming the key', () => {
            const locale = defineComputedKey({ name: 'locale', compute: () => 'de' });

            expect(() => compileQuery(new Query(), {
                keyResolvers: { member: [locale, keyRowsResolver(settings())] },
                schema: 'ticket',
            })).toThrow(expect.objectContaining({
                feature: 'key-resolver:overlap',
                message: expect.stringContaining('"locale"'),
            }));
        });

        it('should leave the overlap of two key rows resolvers to them, next to a generic resolver', () => {
            const nickname = defineComputedKey({ name: 'nickname', compute: () => 'x' });

            expect(() => compileQuery(new Query(), {
                keyResolvers: { member: [nickname, keyRowsResolver(settings()), keyRowsResolver({ ...flags(), keys: ['locale'] })] },
                schema: 'ticket',
            })).toThrow(expect.objectContaining({
                feature: 'key-value:overlap',
                message: expect.stringContaining('"locale"'),
            }));
        });

        it('should refuse a declaration with both or neither of keys and prefix', () => {
            expectFeature(() => keyRowsResolver({ rows: [], foreignKey: 'id' }), 'key-value:keys-or-prefix');
            expectFeature(() => keyRowsResolver({
                rows: [],
                foreignKey: 'id',
                keys: ['a'],
                prefix: 'b',
            }), 'key-value:keys-or-prefix');
        });
    });

    describe('wildcard prefix', () => {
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
                ticketId: 1,
                name: 'APP.secret',
                value: 's',
            },
            {
                ticketId: 2,
                name: 'department',
                value: 'ops',
            },
        ];

        const options = () : QueryVisitorOptions => ({
            keyResolvers: {
                ticket: [keyRowsResolver({
                    rows: attributeRows,
                    foreignKey: 'ticketId',
                    prefix: 'attributes',
                    encode,
                })],
            },
            ...schemaOptions('ticket'),
        });
        const tickets = () : ObjectLiteral[] => buildTickets().slice(0, 3).map(({ id, title }) => ({ id, title }));
        const fields = (...items: (string | Field)[]) => new Query({ fields: new Fields(items.map((item) => (typeof item === 'string' ? new Field(item) : item))) });

        it('should mount every key of a whole-prefix read', () => {
            const { data } = applyQuery(fields('id', 'attributes'), tickets(), options());

            expect(data).toEqual([
                {
                    id: 1,
                    attributes: {
                        department: 'sales', 
                        'app.theme': 'dark', 
                        'APP.secret': 's', 
                    }, 
                },
                { id: 2, attributes: { department: 'ops' } },
                { id: 3, attributes: {} },
            ]);
        });

        it('should load only the named keys, dots kept', () => {
            const { data } = applyQuery(fields('id', 'attributes.app.theme'), tickets(), options());

            expect(data).toEqual([
                { id: 1, attributes: { 'app.theme': 'dark' } },
                { id: 2, attributes: {} },
                { id: 3, attributes: {} },
            ]);
        });

        it('should drop an excluded key of a whole-prefix read', () => {
            const { data } = applyQuery(
                fields('id', 'attributes', new Field('attributes.department', FieldOperator.EXCLUDE)),
                tickets(),
                options(),
            );

            expect(data.map((item) => item.attributes)).toEqual([{ 'app.theme': 'dark', 'APP.secret': 's' }, {}, {}]);
        });

        it('should never load a prefix without a fieldset', () => {
            const { data } = applyQuery(new Query(), tickets(), options());

            expect(data[0]).toEqual({ id: 1, title: 'one' });
        });

        it('should hide the keys a name suffix condition fails, case-sensitively', () => {
            const condition = and(startsWith(ITSELF, 'app.'));
            const { data } = applyQuery(
                fields('id', new Field('attributes', undefined, undefined, condition)),
                tickets(),
                options(),
            );

            expect(data.map((item) => item.attributes)).toEqual([{ 'app.theme': 'dark' }, {}, {}]);

            const negated = applyQuery(
                fields('id', new Field('attributes', undefined, undefined, not(eq(ITSELF, 'department')))),
                tickets(),
                options(),
            );

            expect(negated.data.map((item) => item.attributes)).toEqual([{ 'app.theme': 'dark', 'APP.secret': 's' }, {}, {}]);
        });

        it('should hide a named key a field condition fails, judged on the record carrying the map', () => {
            const { data } = applyQuery(
                fields('id', 'title', 'attributes.department', new Field('attributes.app.theme', undefined, not(eq('title', 'one')))),
                tickets(),
                options(),
            );

            // the sibling entry stays.
            expect(data).toEqual([
                {
                    id: 1, 
                    title: 'one', 
                    attributes: { department: 'sales' }, 
                },
                {
                    id: 2, 
                    title: 'two', 
                    attributes: { department: 'ops' }, 
                },
                {
                    id: 3, 
                    title: 'three', 
                    attributes: {}, 
                },
            ]);

            const kept = applyQuery(
                fields('id', new Field('attributes.app.theme', undefined, eq('title', 'one')), new Field('attributes.department', undefined, eq('title', 'one'))),
                tickets(),
                options(),
            );

            expect(kept.data).toEqual([
                { id: 1, attributes: { department: 'sales', 'app.theme': 'dark' } },
                { id: 2, attributes: {} },
                { id: 3, attributes: {} },
            ]);
        });

        it('should filter on a key, dots kept', () => {
            const { data } = applyQuery(new Query({ filters: and(eq('attributes.app.theme', 'dark')) }), tickets(), options());

            expect(titles(data)).toEqual(['one']);
        });

        it('should refuse a filter on the prefix itself, traced at the key', () => {
            expectFeature(
                () => applyQuery(new Query({ filters: and(eq('attributes', 'x')) }), tickets(), options()),
                'filters:key-resolver-prefix',
                ['attributes'],
            );
        });

        it('should refuse an include of a served prefix: the prefix is no relation', () => {
            for (const name of ['attributes', 'attributes.department']) {
                expectFeature(() => applyQuery(new Query({
                    relations: new Relations([new Relation(name)]),
                    fields: new Fields([new Field('id')]),
                }), tickets(), options()), 'relations:key-resolver');
            }
        });

        it('should replace an input map with the mounted one', () => {
            const { data } = applyQuery(fields('id', 'attributes'), [{ id: 2, attributes: { stale: true } }], options());

            expect(data).toEqual([{ id: 2, attributes: { department: 'ops' } }]);
        });
    });
});

describe('exports (key resolvers)', () => {
    it('should export the factory, not the resolver class or the internal compiler', async () => {
        const module = await import('../../../src');

        expect(module).toHaveProperty('keyRowsResolver');
        expect(module).not.toHaveProperty('KeyRowsResolver');
        expect(module).not.toHaveProperty('compileStrict');
    });
});
