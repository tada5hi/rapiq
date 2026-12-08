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
    defineSchema,
    eq,
    isBaseError,
} from '@rapiq/core';
import type { DataSource, DataSourceOptions, SelectQueryBuilder } from 'typeorm';
import type { TypeormKeyTableResolverOptions } from '../../src';
import {
    SchemaEntityMismatchError,
    TypeormAdapter,
    assertSchemaMatchesEntity,
    keyTableResolver,
} from '../../src';
import {
    Deal,
    Lead,
    LeadScore,
    Person,
    PersonSetting,
} from '../data/entity/person';
import { createDataSource, createDataSourceOptions } from '../data/factory';
import { serveKeys, serveKeysOf } from '../data/key-resolvers';

// rows of every person, a lead included.
const settings : TypeormKeyTableResolverOptions<PersonSetting> = {
    target: PersonSetting,
    foreignKey: 'personId',
    keys: ['locale'],
    decode: (row) => row.value,
    encode: (operand) => (typeof operand === 'string' ? { value: operand } : undefined),
};

// rows of a lead only.
const scores : TypeormKeyTableResolverOptions<LeadScore> = {
    target: LeadScore,
    foreignKey: 'leadId',
    keys: ['score'],
    decode: (row) => row.value,
    encode: (operand) => (typeof operand === 'string' ? { value: operand } : undefined),
};

/**
 * The resolvers by schema: a lead is a person too, so the settings serve
 * both schemas of the hierarchy.
 */
const resolvers = {
    person: [keyTableResolver(settings)],
    lead: [keyTableResolver(settings), keyTableResolver(scores)],
};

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

describe('src/adapter/module.ts (key-value tables of an inheritance hierarchy)', () => {
    let dataSource : DataSource;

    beforeAll(async () => {
        dataSource = createDataSource({
            ...createDataSourceOptions(),
            entities: [Person, Lead, PersonSetting, LeadScore, Deal],
        } as DataSourceOptions);
        await dataSource.initialize();
        await dataSource.synchronize();

        const alice = await dataSource.getRepository(Person).save({ name: 'alice' });
        const root = await dataSource.getRepository(Lead).save({ name: 'root', company: 'acme' });
        const other = await dataSource.getRepository(Lead).save({ name: 'other', company: 'corp' });

        await dataSource.getRepository(PersonSetting).save([
            {
                personId: alice.id, 
                name: 'locale', 
                value: 'de', 
            },
            {
                personId: root.id, 
                name: 'locale', 
                value: 'fr', 
            },
        ]);
        await dataSource.getRepository(LeadScore).save([
            {
                leadId: root.id, 
                name: 'score', 
                value: '10', 
            },
        ]);
        await dataSource.getRepository(Deal).save([
            {
                title: 'one', 
                person_id: alice.id, 
                lead_id: root.id, 
            },
            {
                title: 'two', 
                person_id: root.id, 
                lead_id: other.id, 
            },
        ]);
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    async function run<T extends ObjectLiteral>(
        queryBuilder: SelectQueryBuilder<T>,
        query: Query,
    ) : Promise<ObjectLiteral[]> {
        const adapter = new TypeormAdapter({
            queryBuilder,
            ...serveKeysOf(queryBuilder, [Person, resolvers.person], [Lead, resolvers.lead]),
        });
        const output = adapter.execute(query);
        const entities = await queryBuilder.getMany();

        await output.complete(entities);

        return entities as ObjectLiteral[];
    }

    const leads = () => dataSource.getRepository(Lead)
        .createQueryBuilder('lead')
        .orderBy('lead.id', 'ASC');

    const persons = () => dataSource.getRepository(Person)
        .createQueryBuilder('person')
        .orderBy('person.id', 'ASC');

    const deals = () => dataSource.getRepository(Deal)
        .createQueryBuilder('deal')
        .orderBy('deal.id', 'ASC');

    it('should serve a source of the parent entity on a child entity root', async () => {
        const entities = await run(leads(), buildQuery([], [], eq('locale', 'fr')));

        expect(entities.map((entity) => [entity.name, entity.locale, entity.score]))
            .toEqual([['root', 'fr', '10']]);
    });

    it('should serve a source of the parent entity on a relation to a child entity', async () => {
        const entities = await run(deals(), buildQuery(['lead'], ['title', 'lead.locale']));

        expect(entities.map((entity) => [entity.title, entity.lead.locale]))
            .toEqual([['one', 'fr'], ['two', null]]);
    });

    it('should not serve a source of a child entity on the parent entity', async () => {
        const entities = await run(persons(), buildQuery([]));

        expect(entities.map((entity) => [entity.name, entity.locale, entity.score]))
            .toEqual([['alice', 'de', undefined], ['root', 'fr', undefined], ['other', null, undefined]]);

        const related = await run(deals(), buildQuery(['person', 'lead']));

        expect(related.map((entity) => [entity.person.score, entity.lead.score]))
            .toEqual([[undefined, '10'], [undefined, null]]);
    });

    it('should refuse a source serving a column of a child entity it serves when the key is read', () => {
        const shadow = keyTableResolver<PersonSetting>({ ...settings, keys: ['company'] });
        const queryBuilder = leads();
        const adapter = new TypeormAdapter({ queryBuilder, ...serveKeysOf(queryBuilder, [Person, [shadow]], [Lead, [shadow]]) });

        expectAdapterError(
            () => adapter.execute(buildQuery([], ['name', 'company'])),
            'key-resolver:overlap',
        );
    });

    it('should accept a name a source of the parent entity serves on a child entity schema', () => {
        expect(() => assertSchemaMatchesEntity(
            defineSchema<ObjectLiteral>({ name: 'lead', fields: { allowed: ['id', 'name', 'locale', 'score'] } }),
            Lead,
            dataSource,
            { keyResolvers: resolvers },
        )).not.toThrow();

        expect(() => assertSchemaMatchesEntity(
            defineSchema<ObjectLiteral>({ name: 'person', fields: { allowed: ['id', 'name', 'score'] } }),
            Person,
            dataSource,
            { keyResolvers: resolvers },
        )).toThrow(SchemaEntityMismatchError);
    });
});

describe('src/adapter/key-value/module.ts (a resolver reused across a re-initialized data source)', () => {
    let dataSource : DataSource;

    const seed = async () => {
        const [alice] = await dataSource.getRepository(Person).save([{ name: 'alice' }, { name: 'bob' }]);

        await dataSource.getRepository(PersonSetting).save({
            personId: alice!.id,
            name: 'locale',
            value: 'de',
        });
    };

    beforeAll(async () => {
        dataSource = createDataSource({
            ...createDataSourceOptions(),
            entities: [Person, Lead, PersonSetting, LeadScore, Deal],
        } as DataSourceOptions);
        await dataSource.initialize();
        await dataSource.synchronize();
        await seed();
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    it('should serve its keys on the metadata a re-initialization builds', async () => {
        const resolver = keyTableResolver(settings);

        const read = async () => {
            const queryBuilder = dataSource.getRepository(Person)
                .createQueryBuilder('person')
                .orderBy('person.id', 'ASC');
            const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [resolver]) });
            const output = adapter.execute(buildQuery([], ['name', 'locale'], eq('locale', 'de')));
            const entities = await queryBuilder.getMany();

            await output.complete(entities);

            return entities.map((entity) => [entity.name, (entity as ObjectLiteral).locale]);
        };

        expect(await read()).toEqual([['alice', 'de']]);

        // initialize() builds new entity metadata for the same entities.
        await dataSource.destroy();
        await dataSource.initialize();
        await dataSource.synchronize();
        await seed();

        expect(await read()).toEqual([['alice', 'de']]);
    });
});
