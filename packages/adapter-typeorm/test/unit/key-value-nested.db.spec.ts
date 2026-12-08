/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, ObjectLiteral } from '@rapiq/core';
import {
    ErrorCode,
    Field,
    Fields,
    Query,
    Relation,
    Relations,
    elemMatch,
    eq,
    isBaseError,
    not,
} from '@rapiq/core';
import type {
    DataSource,
    DataSourceOptions,
    Logger,
    QueryRunner,
    SelectQueryBuilder,
} from 'typeorm';
import type { TypeormAdapterOptions, TypeormKeyTableResolverOptions } from '../../src';
import { TypeormAdapter, keyTableResolver } from '../../src';
import {
    Member,
    MemberFlag,
    MemberSetting,
    Team,
    Ticket,
    TicketNote,
} from '../data/entity/member';
import { createDataSource, createDataSourceOptions } from '../data/factory';
import { serveKeysOf } from '../data/key-resolvers';

/**
 * Records every statement, so a spec can count the side queries
 * `hydrate` issues.
 */
class RecordingLogger implements Logger {
    queries : string[] = [];

    logQuery(query: string, _parameters?: unknown[], _queryRunner?: QueryRunner) {
        this.queries.push(query);
    }

    logQueryError() {}

    logQuerySlow() {}

    logSchemaBuild() {}

    logMigration() {}

    log() {}
}

// the settings of a member.
const settings : TypeormKeyTableResolverOptions<MemberSetting> = {
    target: MemberSetting,
    foreignKey: 'memberId',
    keys: ['locale', 'theme'],
    decode: (row) => row.value,
    encode: (operand) => (typeof operand === 'string' ? { value: operand } : undefined),
};

// the flags of a member, by a reference that is not its primary key.
const flags : TypeormKeyTableResolverOptions<MemberFlag> = {
    target: MemberFlag,
    reference: 'code',
    foreignKey: 'memberCode',
    keys: ['badge'],
    decode: (row) => row.value,
    encode: (operand) => (typeof operand === 'string' ? { value: operand } : undefined),
};

// the notes of a ticket, joined by no relation.
const notes : TypeormKeyTableResolverOptions<TicketNote> = {
    target: TicketNote,
    foreignKey: 'ticketId',
    keys: ['priority'],
    decode: (row) => row.value,
    encode: (operand) => (typeof operand === 'string' ? { value: operand } : undefined),
};

/**
 * The resolvers of the members and of the tickets, for every root.
 */
const serveTables = (queryBuilder: SelectQueryBuilder<any>) => serveKeysOf(
    queryBuilder,
    [Member, [keyTableResolver(settings), keyTableResolver(flags)]],
    [Ticket, [keyTableResolver(notes)]],
);

function buildQuery(
    relations: string[],
    fields: string[] = [],
    filters?: ICondition,
) : Query {
    return new Query({
        relations: new Relations(relations.map((name) => new Relation(name))),
        fields: new Fields(fields.map((name) => new Field(name))),
        ...(filters ? { filters } : {}),
    } as ConstructorParameters<typeof Query>[0]);
}

function definedKeys(entity: ObjectLiteral) {
    return Object.keys(entity)
        .filter((key) => typeof entity[key] !== 'undefined')
        .sort();
}

function expectAdapterError(fn: () => unknown, feature: string) {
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

describe('src/adapter/module.ts (key-value tables of joined relations, rapiq#1040)', () => {
    let dataSource : DataSource;
    let logger : RecordingLogger;

    beforeAll(async () => {
        logger = new RecordingLogger();
        dataSource = createDataSource({
            ...createDataSourceOptions(),
            entities: [Team, Member, MemberSetting, MemberFlag, Ticket, TicketNote],
            logger,
        } as DataSourceOptions);
        await dataSource.initialize();
        await dataSource.synchronize();

        const [red, blue] = await dataSource.getRepository(Team).save([
            { name: 'red' },
            { name: 'blue' },
        ]);

        const [alice, bob, , dave] = await dataSource.getRepository(Member).save([
            {
                name: 'alice',
                code: 'a',
                team_id: red!.id,
            },
            {
                name: 'bob',
                code: 'b',
                team_id: red!.id,
            },
            {
                name: 'carol',
                code: 'c',
                team_id: blue!.id,
            },
            {
                name: 'dave',
                code: 'd',
                team_id: null,
            },
        ]);

        const members = await dataSource.getRepository(Member).find();
        const byName = (name: string) => members.find((member) => member.name === name)!.id;

        await dataSource.getRepository(MemberSetting).save([
            {
                memberId: byName('alice'),
                name: 'locale',
                value: 'de',
            },
            {
                memberId: byName('alice'),
                name: 'theme',
                value: 'dark',
            },
            {
                memberId: byName('bob'),
                name: 'locale',
                value: 'en',
            },
            {
                memberId: byName('carol'),
                name: 'locale',
                value: 'fr',
            },
        ]);

        await dataSource.getRepository(MemberFlag).save([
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
        ]);

        const [one] = await dataSource.getRepository(Ticket).save([
            { title: 'one', member_id: alice!.id },
            { title: 'two', member_id: bob!.id },
            { title: 'three', member_id: dave!.id },
            { title: 'four', member_id: null },
        ]);

        await dataSource.getRepository(TicketNote).save({
            ticketId: one!.id,
            name: 'priority',
            value: 'high',
        });
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    // the loads of the member tables; the root-owned notes load at
    // every ticket root.
    const sideQueries = () => logger.queries.filter(
        (query) => /member_setting|member_flag/i.test(query),
    );

    async function run<T extends ObjectLiteral>(
        queryBuilder: SelectQueryBuilder<T>,
        query: Query,
        options: Partial<TypeormAdapterOptions> = {},
    ) : Promise<ObjectLiteral[]> {
        const adapter = new TypeormAdapter({
            queryBuilder,
            ...serveTables(queryBuilder),
            ...options,
        });
        const output = adapter.execute(query);
        const entities = await queryBuilder.getMany();

        logger.queries = [];
        await output.complete(entities);

        return entities as ObjectLiteral[];
    }

    const tickets = () => dataSource.getRepository(Ticket)
        .createQueryBuilder('ticket')
        .orderBy('ticket.id', 'ASC');

    const teams = () => dataSource.getRepository(Team)
        .createQueryBuilder('team')
        .orderBy('team.id', 'ASC');

    const byTitle = (entities: ObjectLiteral[], title: string) => entities.find((entity) => entity.title === title)!;

    it('should mount every served name on an included relation without fields', async () => {
        const entities = await run(tickets(), buildQuery(['member']));

        expect(sideQueries()).toHaveLength(2);

        const alice = byTitle(entities, 'one').member;

        expect(alice).toMatchObject({
            name: 'alice',
            code: 'a',
            locale: 'de',
            theme: 'dark',
            badge: 'gold',
        });
        expect(byTitle(entities, 'two').member).toMatchObject({
            name: 'bob',
            locale: 'en',
            theme: null,
            badge: null,
        });
        expect(byTitle(entities, 'three').member).toMatchObject({
            name: 'dave',
            locale: null,
            theme: null,
            badge: null,
        });

        // a missing to-one relation mounts nothing.
        expect(byTitle(entities, 'four').member).toBeNull();
        // the root-owned table serves the root as before.
        expect(byTitle(entities, 'one').priority).toEqual('high');
        expect(byTitle(entities, 'two').priority).toBeNull();
    });

    it('should load only the named of a narrowed relation and keep its primary key', async () => {
        const entities = await run(tickets(), buildQuery(['member'], ['title', 'member.locale']));

        expect(sideQueries()).toHaveLength(1);

        const one = byTitle(entities, 'one');

        expect(definedKeys(one)).toEqual(['member', 'title']);
        // the primary key is the relation's id-only baseline (#847).
        expect(definedKeys(one.member)).toEqual(['id', 'locale']);
        expect(one.member.locale).toEqual('de');
        expect(byTitle(entities, 'three').member.locale).toBeNull();
        expect(byTitle(entities, 'four').member).toBeNull();
    });

    it('should load no served name of a relation narrowed to columns', async () => {
        const entities = await run(tickets(), buildQuery(['member'], ['title', 'member.name']));

        expect(sideQueries()).toHaveLength(0);

        const one = byTitle(entities, 'one');

        expect(definedKeys(one.member)).toEqual(['id', 'name']);
        expect(one.member.name).toEqual('alice');
    });

    it('should load only the requested served name next to a column of a relation', async () => {
        const entities = await run(tickets(), buildQuery(['member'], ['title', 'member.name', 'member.locale']));

        expect(sideQueries()).toHaveLength(1);

        const one = byTitle(entities, 'one');

        expect(definedKeys(one.member)).toEqual(['id', 'locale', 'name']);
        expect(one.member.locale).toEqual('de');
    });

    it('should strip an appended reference of a narrowed relation', async () => {
        const entities = await run(tickets(), buildQuery(['member'], ['title', 'member.badge']));

        expect(sideQueries()).toHaveLength(1);

        for (const entity of entities) {
            if (entity.member) {
                expect(definedKeys(entity.member)).toEqual(['badge', 'id']);
            }
        }

        expect(byTitle(entities, 'one').member.badge).toEqual('gold');
        expect(byTitle(entities, 'two').member.badge).toBeNull();
    });

    it('should load no closed set for a relation hydrated key-only', async () => {
        const entities = await run(tickets(), buildQuery(['member']), { relations: { hydrationMode: 'key' } });

        expect(sideQueries()).toHaveLength(0);
        expect(definedKeys(byTitle(entities, 'one').member)).toEqual(['id']);
    });

    it('should load the named keys of a relation hydrated key-only, stripping a reference beyond its primary key', async () => {
        const entities = await run(
            tickets(),
            buildQuery(['member'], ['title', 'member.badge']),
            { relations: { hydrationMode: 'key' } },
        );

        expect(sideQueries()).toHaveLength(1);
        // `code`, the reference of the flags, is no baseline key.
        expect(definedKeys(byTitle(entities, 'one').member)).toEqual(['badge', 'id']);
        expect(byTitle(entities, 'one').member.badge).toEqual('gold');
    });

    it('should filter on a served name of a relation joined for the filter only', async () => {
        const entities = await run(tickets(), buildQuery([], [], eq('member.locale', 'de')));

        expect(entities.map((entity) => entity.title)).toEqual(['one']);
        // the relation is not hydrated, so nothing is loaded for it.
        expect(entities[0]!.member).toBeUndefined();
        expect(sideQueries()).toHaveLength(0);
    });

    it('should load no served name of a relation joinAndSelect hydrates for a filter', async () => {
        const entities = await run(
            tickets(),
            buildQuery([], [], eq('member.locale', 'de')),
            { relations: { joinAndSelect: true } },
        );

        expect(entities.map((entity) => entity.title)).toEqual(['one']);
        expect(entities[0]!.member.name).toEqual('alice');
        expect(entities[0]!.member.locale).toBeUndefined();
        expect(sideQueries()).toHaveLength(0);
    });

    it('should negate a served name of a relation null-inclusively', async () => {
        const entities = await run(tickets(), buildQuery([], [], not(eq('member.locale', 'de'))));

        expect(entities.map((entity) => entity.title)).toEqual(['two', 'three', 'four']);
    });

    it('should filter on a served name with a non-primary reference', async () => {
        const entities = await run(tickets(), buildQuery([], [], eq('member.badge', 'gold')));

        expect(entities.map((entity) => entity.title)).toEqual(['one']);
    });

    it('should mount the keys of one schema at two paths, at depth three, on every element', async () => {
        const entities = await run(tickets(), buildQuery(['member', 'member.team', 'member.team.members']));

        const alice = byTitle(entities, 'one').member;

        expect(alice.locale).toEqual('de');
        expect(alice.team.name).toEqual('red');

        const members = [...alice.team.members].sort((a, b) => a.name.localeCompare(b.name));

        expect(members.map((member: ObjectLiteral) => [member.name, member.locale, member.badge])).toEqual([
            ['alice', 'de', 'gold'],
            ['bob', 'en', null],
        ]);

        // dave has no team.
        expect(byTitle(entities, 'three').member.team).toBeNull();
    });

    it('should strip the appended references at both paths', async () => {
        const entities = await run(tickets(), buildQuery(
            ['member', 'member.team', 'member.team.members'],
            ['title', 'member.badge', 'member.team.members.badge'],
        ));

        const alice = byTitle(entities, 'one').member;

        expect(definedKeys(alice)).toEqual(['badge', 'id', 'team']);
        expect(alice.badge).toEqual('gold');

        for (const member of alice.team.members) {
            expect(definedKeys(member)).toEqual(['badge', 'id']);
        }

        expect(alice.team.members.map((member: ObjectLiteral) => member.badge).sort())
            .toEqual(['gold', null].sort());
    });

    it('should keep an appended root key on an entity a path selecting it shares', async () => {
        // TypeORM builds one object per alias and row; a caller sharing
        // the root alice with her team's members (an identity map, say)
        // hands hydrate() one object at two paths. The members path
        // reads `id` by a pick, then as the primary key of a narrowed
        // relation.
        for (const pick of ['team.members.id', 'team.members.locale']) {
            const queryBuilder = dataSource.getRepository(Member)
                .createQueryBuilder('member')
                .orderBy('member.id', 'ASC');
            const adapter = new TypeormAdapter({ queryBuilder, ...serveTables(queryBuilder) });
            const output = adapter.execute(buildQuery(['team', 'team.members'], ['name', 'locale', pick]));
            const entities = await queryBuilder.getMany() as ObjectLiteral[];
            const alice = entities.find((entity) => entity.name === 'alice')!;

            alice.team.members = alice.team.members.map((member: ObjectLiteral) => (member.id === alice.id ? alice : member));

            await output.complete(entities);

            expect(alice).toMatchObject({ id: expect.any(Number), locale: 'de' });
            // dave has no team: the root appended his `id` alone.
            expect(entities.find((entity) => entity.name === 'dave')!.id).toBeUndefined();
        }
    });

    it('should mount a served name on every element of a to-many relation', async () => {
        const entities = await run(teams(), buildQuery(['members']));

        const red = entities.find((entity) => entity.name === 'red')!;
        const locales = red.members.map((member: ObjectLiteral) => member.locale).sort();

        expect(locales).toEqual(['de', 'en']);
    });

    it('should filter any element of a to-many relation and keep its other elements', async () => {
        const entities = await run(teams(), buildQuery(['members'], [], eq('members.locale', 'de')));

        expect(entities.map((entity) => entity.name)).toEqual(['red']);
        expect(entities[0]!.members.map((member: ObjectLiteral) => member.name).sort())
            .toEqual(['alice', 'bob']);

        // a negation reads like its column analog (alice is the only `de`).
        const negated = await run(teams(), buildQuery([], [], not(eq('members.locale', 'de'))));
        const column = await run(teams(), buildQuery([], [], not(eq('members.name', 'alice'))));

        expect(negated.map((entity) => entity.name)).toEqual(column.map((entity) => entity.name));
    });

    it('should refuse a served name inside an elemMatch interior', async () => {
        const queryBuilder = teams();
        const adapter = new TypeormAdapter({ queryBuilder, ...serveTables(queryBuilder) });

        expectAdapterError(
            () => adapter.execute(buildQuery([], [], elemMatch('members', eq('locale', 'de')))),
            'filters:key-resolver-elem-match',
        );
    });

    it('should refuse an include of a served name of a relation with an issue trace', () => {
        // a key is no relation: refused as the client error it is (400).
        const queryBuilder = tickets();
        const adapter = new TypeormAdapter({ queryBuilder, ...serveTables(queryBuilder) });

        // with the relation included or not: either way one refusal.
        for (const relations of [['member', 'member.locale'], ['member.locale']]) {
            let error : unknown;

            try {
                adapter.execute(buildQuery(relations));
            } catch (e) {
                error = e;
            }

            expect(isBaseError(error)).toBe(true);
            expect(error).toMatchObject({ code: ErrorCode.FEATURE_UNSUPPORTED, feature: 'relations:key-resolver' });
            expect((error as { issues: unknown[] }).issues).toEqual([
                expect.objectContaining({ code: ErrorCode.FEATURE_UNSUPPORTED, path: ['member', 'locale'] }),
            ]);
        }
    });

    it('should refuse a served name the records store themselves when it is read', () => {
        const shadow = keyTableResolver<MemberSetting>({ ...settings, keys: ['code'] });

        for (const [queryBuilder, key] of [[tickets(), 'member.code'], [teams(), 'members.code']] as const) {
            const adapter = new TypeormAdapter({ queryBuilder, ...serveKeysOf(queryBuilder, [Member, [shadow]]) });

            expectAdapterError(
                () => adapter.execute(buildQuery([], [], eq(key, 'x'))),
                'key-resolver:overlap',
            );
        }
    });

    it('should ignore the tables of a schema the query never reaches', async () => {
        const entities = await run(tickets(), buildQuery([]));

        expect(sideQueries()).toHaveLength(0);
        expect(byTitle(entities, 'one').priority).toEqual('high');
        expect(byTitle(entities, 'one').locale).toBeUndefined();
    });
});
