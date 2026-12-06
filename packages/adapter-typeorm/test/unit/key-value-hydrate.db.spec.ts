/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '@rapiq/core';
import {
    ErrorCode,
    Field,
    FieldOperator,
    Fields,
    Query,
    Relation,
    Relations,
    SchemaRegistry,
    and,
    defineQuery,
    defineSchema,
    eq,
    inArray,
    isBaseError,
} from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
import type {
    DataSource,
    DataSourceOptions,
    Logger,
    QueryRunner,
    SelectQueryBuilder,
} from 'typeorm';
import type { TypeormKeyTableResolverOptions } from '../../src';
import { TypeormAdapter, keyTableResolver } from '../../src';
import {
    Account,
    AccountEntry,
    AccountFlag,
    AccountPrivateEntry,
    AccountPublicEntry,
    AccountSecret,
    AccountSetting,
    Vault,
    VaultKey,
} from '../data/entity/account';
import { Realm } from '../data/entity/realm';
import { Role } from '../data/entity/role';
import { RoleDetail } from '../data/entity/role-detail';
import { Parcel, Shipment } from '../data/entity/shipment';
import { User } from '../data/entity/user';
import { UserAttribute } from '../data/entity/user-attribute';
import { createDataSource, createDataSourceOptions, createUnconnectedDataSource } from '../data/factory';
import { serveKeys, serveKeysOf } from '../data/key-resolvers';

type HydratedUser = User & {
    clientId?: string | null,
    tokenUrl?: string | null,
};

type LoggedQuery = {
    query: string,
    parameters: unknown[],
    queryRunner: QueryRunner | undefined,
};

/**
 * Records every statement the data source runs, so a spec can count
 * and inspect the side queries `hydrate` issues.
 */
class RecordingLogger implements Logger {
    queries : LoggedQuery[] = [];

    logQuery(query: string, parameters?: unknown[], queryRunner?: QueryRunner) {
        this.queries.push({
            query, 
            parameters: parameters || [], 
            queryRunner, 
        });
    }

    logQueryError() {}

    logQuerySlow() {}

    logSchemaBuild() {}

    logMigration() {}

    log() {}
}

const internal : TypeormKeyTableResolverOptions<UserAttribute> = {
    target: UserAttribute,
    foreignKey: 'userId',
    condition: eq('kind', 'internal'),
    keys: ['clientId', 'tokenUrl'],
    decode: (row) => row.value,
    encode: (operand) => (typeof operand === 'string' ? { value: operand } : undefined),
};

const custom : TypeormKeyTableResolverOptions<UserAttribute> = {
    target: UserAttribute,
    foreignKey: 'userId',
    condition: eq('kind', 'custom'),
    keys: ['theme'],
    decode: (row) => row.value,
    encode: (operand) => (typeof operand === 'string' ? { value: operand } : undefined),
};

const setting : TypeormKeyTableResolverOptions<AccountSetting> = {
    target: AccountSetting,
    foreignKey: 'accountCode',
    reference: 'code',
    keys: ['color'],
    decode: (row) => row.value,
    encode: (operand) => (typeof operand === 'string' ? { value: operand } : undefined),
};

/**
 * first name -> internal and custom rows. `none` has no row at all.
 */
const SEED : Record<string, { internal: Record<string, string>, custom: Record<string, string> }> = {
    alpha: { internal: { clientId: 'a1', tokenUrl: 'https://a' }, custom: { theme: 'dark' } },
    beta: { internal: { clientId: 'b1' }, custom: {} },
    gamma: { internal: { clientId: 'c1', tokenUrl: 'https://c' }, custom: { theme: 'light' } },
    none: { internal: {}, custom: {} },
};

/**
 * Entity classes declare their properties as fields, so a column the
 * select omits is an own property holding undefined.
 */
function definedKeys(entity: ObjectLiteral) {
    return Object.keys(entity)
        .filter((key) => typeof entity[key] !== 'undefined')
        .sort();
}

function expected(name: string, key: string) {
    const seed = SEED[name]!;

    return seed.internal[key] ?? seed.custom[key] ?? null;
}

describe('src/adapter/module.ts (key-value table hydrate, rapiq#917)', () => {
    let dataSource : DataSource;
    let logger : RecordingLogger;

    beforeAll(async () => {
        logger = new RecordingLogger();
        dataSource = createDataSource({
            ...createDataSourceOptions(),
            entities: [
                Role,
                RoleDetail,
                User,
                UserAttribute,
                Realm,
                Account,
                AccountSetting,
                AccountSecret,
                AccountEntry,
                AccountPublicEntry,
                AccountPrivateEntry,
                Vault,
                VaultKey,
            ],
            logger,
        } as DataSourceOptions);
        await dataSource.initialize();
        await dataSource.synchronize();

        const users = dataSource.getRepository(User);
        const attributes = dataSource.getRepository(UserAttribute);

        for (const [name, seed] of Object.entries(SEED)) {
            const user = await users.save(users.create({
                first_name: name,
                last_name: 'kvh',
                age: 30,
                email: `${name}@example.com`,
            }));

            const rows = [
                ...Object.entries(seed.internal).map(([key, value]) => ({
                    kind: 'internal', 
                    name: key, 
                    value, 
                })),
                ...Object.entries(seed.custom).map(([key, value]) => ({
                    kind: 'custom', 
                    name: key, 
                    value, 
                })),
            ];

            await attributes.save(rows.map((row) => attributes.create({
                ...row,
                valueType: 'string',
                userId: user.id,
            })));
        }

        // alpha and gamma belong to a realm, beta and none to none.
        const realm = await dataSource.getRepository(Realm).save({ name: 'kvrealm' });

        await users.update({ first_name: 'alpha' }, { realm_id: realm.id });
        await users.update({ first_name: 'gamma' }, { realm_id: realm.id });

        await dataSource.getRepository(Account).save([
            { code: 'acme', label: 'Acme' },
            { code: 'zeta', label: 'Zeta' },
            { code: 'omega', label: 'Omega' },
        ]);
        await dataSource.getRepository(AccountSetting).save([
            {
                accountCode: 'acme', 
                name: 'color', 
                value: 'red', 
            },
            {
                accountCode: 'zeta', 
                name: 'color', 
                value: 'blue', 
            },
            {
                accountCode: 'omega',
                name: 'color',
                value: 'gray',
            },
        ]);

        // omega's only row is soft-deleted.
        await dataSource.getRepository(AccountSetting).softDelete({ accountCode: 'omega' });

        const [acmeVault, zetaVault] = await dataSource.getRepository(Vault).save([
            { code: 'acme', label: 'Acme vault' },
            { code: 'zeta', label: 'Zeta vault' },
        ]);

        await dataSource.getRepository(VaultKey).save([
            {
                label: 'one',
                code: 'zeta',
                vault_id: acmeVault!.id,
            },
            {
                label: 'two',
                code: 'acme',
                vault_id: zetaVault!.id,
            },
            {
                label: 'three',
                code: null,
                vault_id: null,
            },
        ]);

        // zeta's only `motto` is a row of the sibling child entity.
        await dataSource.getRepository(AccountPublicEntry).save({
            accountCode: 'acme',
            name: 'motto',
            value: 'hello',
        });
        await dataSource.getRepository(AccountPrivateEntry).save({
            accountCode: 'zeta',
            name: 'motto',
            value: 'hidden',
        });

        // the unscoped row is the live one; the scoped row must not leak.
        await dataSource.getRepository(AccountSecret).save([
            {
                accountCode: 'acme',
                name: 'apiKey',
                value: 'live',
                scope: null,
            },
            {
                accountCode: 'acme',
                name: 'apiKey',
                value: 'staging',
                scope: 'staging',
            },
            {
                accountCode: 'zeta',
                name: 'apiKey',
                value: 'zeta-staging',
                scope: 'staging',
            },
        ]);
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    const build = () => dataSource.getRepository(User)
        .createQueryBuilder('user')
        .where('user.last_name = :lastName', { lastName: 'kvh' })
        .orderBy('user.first_name', 'ASC');

    const sideQueries = () => logger.queries.filter((entry) => /user_attribute/i.test(entry.query));

    const load = async (
        query: Parameters<TypeormAdapter['execute']>[0],
        tables: TypeormKeyTableResolverOptions<UserAttribute>[] = [internal],
    ) => {
        const queryBuilder = build();
        const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, tables.map((item) => keyTableResolver(item))) });
        const output = adapter.execute(query);
        const entities = await queryBuilder.getMany();

        logger.queries = [];
        await output.hydrate(entities);

        return entities as ObjectLiteral[];
    };

    it('should mount requested values next to the selected columns', async () => {
        const entities = await load(defineQuery<ObjectLiteral>({ fields: ['id', 'first_name', 'clientId'] }));

        expect(entities).toHaveLength(4);

        for (const entity of entities) {
            expect(definedKeys(entity)).toEqual(['clientId', 'first_name', 'id']);
            expect(entity.clientId).toEqual(expected(entity.first_name, 'clientId'));
        }

        expect(entities.find((entity) => entity.first_name === 'none')!.clientId).toBeNull();
    });

    it('should return exactly the served field when only it is requested', async () => {
        const entities = await load(defineQuery<ObjectLiteral>({ fields: ['clientId'] }));

        expect(entities.map((entity) => ({ ...entity }))).toEqual([
            { clientId: 'a1' },
            { clientId: 'b1' },
            { clientId: 'c1' },
            { clientId: null },
        ]);
    });

    it('should mount every served name next to every column without fields', async () => {
        const entities = await load(defineQuery<ObjectLiteral>({}));
        const metadata = dataSource.getMetadata(User);

        expect(entities).toHaveLength(4);

        for (const entity of entities) {
            for (const column of metadata.columns) {
                // selected columns hold a value or null, never undefined.
                expect(column.getEntityValue(entity)).not.toBeUndefined();
            }

            expect(entity.clientId).toEqual(expected(entity.first_name, 'clientId'));
            expect(entity.tokenUrl).toEqual(expected(entity.first_name, 'tokenUrl'));
        }
    });

    it('should load only the names the fields hook let through', async () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema<ObjectLiteral>({
            name: 'user',
            fields: {
                allowed: ['id', 'first_name', 'clientId', 'tokenUrl'],
                validateMany: (names: string[]) => Object.fromEntries(names
                    .filter((name) => name !== 'tokenUrl')
                    .map((name) => [name, true])),
            },
        }));

        const parser = new SimpleParser(registry);
        const query = parser.parse({ fields: ['first_name', 'clientId', 'tokenUrl'] }, { schema: 'user' });

        const entities = await load(query);
        const side = sideQueries();

        expect(side).toHaveLength(1);
        expect(side[0]!.parameters).toContain('clientId');
        expect(side[0]!.parameters).not.toContain('tokenUrl');

        for (const entity of entities) {
            expect(definedKeys(entity)).toEqual(['clientId', 'first_name']);
        }
    });

    it('should not load a served secret a fields default leaves out', async () => {
        const secrets : TypeormKeyTableResolverOptions<UserAttribute> = {
            ...internal,
            keys: ['clientId', 'tokenUrl', 'clientSecret'],
        };
        const alpha = await dataSource.getRepository(User).findOneByOrFail({ first_name: 'alpha' });
        const attributes = dataSource.getRepository(UserAttribute);

        await attributes.save(attributes.create({
            kind: 'internal',
            name: 'clientSecret',
            value: 'hunter2',
            valueType: 'string',
            userId: alpha.id,
        }));

        try {
            const registry = new SchemaRegistry();

            registry.add(defineSchema<ObjectLiteral>({
                name: 'user',
                fields: {
                    allowed: ['id', 'first_name', 'clientId', 'tokenUrl', 'clientSecret'],
                    default: ['id', 'first_name', 'clientId'],
                },
            }));

            // no fields parameter: the default applies, not the allow-list.
            const query = new SimpleParser(registry).parse({}, { schema: 'user' });
            const entities = await load(query, [secrets]);
            const side = sideQueries();

            expect(side).toHaveLength(1);
            expect(side[0]!.parameters).toContain('clientId');
            expect(side[0]!.parameters).not.toContain('clientSecret');

            for (const entity of entities) {
                expect(definedKeys(entity)).toEqual(['clientId', 'first_name', 'id']);
            }
        } finally {
            await attributes.delete({ userId: alpha.id, name: 'clientSecret' });
        }
    });

    it('should hydrate exactly the paged entities and keep the total', async () => {
        const queryBuilder = build();
        const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [internal].map((item) => keyTableResolver(item))) });
        const output = adapter.execute(defineQuery<ObjectLiteral>({
            fields: ['first_name', 'clientId', 'tokenUrl'],
            pagination: { limit: 2, offset: 1 },
        }));

        const [entities, total] = await queryBuilder.getManyAndCount();

        logger.queries = [];
        await output.hydrate(entities);

        expect(total).toEqual(4);
        expect(entities.map((entity) => ({ ...entity }))).toEqual([
            {
                first_name: 'beta', 
                clientId: 'b1', 
                tokenUrl: null, 
            },
            {
                first_name: 'gamma', 
                clientId: 'c1', 
                tokenUrl: 'https://c', 
            },
        ]);

        const side = sideQueries();

        expect(side).toHaveLength(1);
        expect(side[0]!.parameters).toHaveLength(2 + 1 + 2);
    });

    it('should issue one side query per table', async () => {
        const entities = await load(defineQuery<ObjectLiteral>({ fields: ['first_name', 'clientId', 'theme'] }), [internal, custom]);

        expect(sideQueries()).toHaveLength(2);

        for (const entity of entities) {
            expect(entity.clientId).toEqual(expected(entity.first_name, 'clientId'));
            expect(entity.theme).toEqual(expected(entity.first_name, 'theme'));
        }
    });

    it('should not query anything for no entities', async () => {
        const queryBuilder = build();
        const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [internal].map((item) => keyTableResolver(item))) });
        const output = adapter.execute(defineQuery<ObjectLiteral>({ fields: ['clientId'] }));

        logger.queries = [];
        await output.hydrate([]);

        expect(logger.queries).toHaveLength(0);
    });

    it('should be a no-op without key-value tables', async () => {
        const queryBuilder = build();
        const adapter = new TypeormAdapter({ queryBuilder });
        const output = adapter.execute(defineQuery<ObjectLiteral>({ fields: ['id'] }));
        const entities = await queryBuilder.getMany();

        logger.queries = [];
        await output.hydrate(entities);

        expect(logger.queries).toHaveLength(0);
        expect(definedKeys(entities[0]!)).toEqual(['id']);
    });

    it('should read through the transaction of the bound builder', async () => {
        await dataSource.transaction(async (manager) => {
            const beta = await manager.getRepository(User).findOneByOrFail({ first_name: 'beta' });

            await manager.getRepository(UserAttribute).save({
                kind: 'internal',
                name: 'tokenUrl',
                value: 'https://uncommitted',
                valueType: 'string',
                userId: beta.id,
            });

            const queryBuilder = manager.getRepository(User)
                .createQueryBuilder('user')
                .where('user.id = :id', { id: beta.id });
            const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [internal].map((item) => keyTableResolver(item))) });
            const output = adapter.execute(defineQuery<ObjectLiteral>({ fields: ['tokenUrl'] }));
            const entities = await queryBuilder.getMany();

            logger.queries = [];
            await output.hydrate(entities);

            expect(entities.map((entity) => ({ ...entity }))).toEqual([{ tokenUrl: 'https://uncommitted' }]);
            expect(sideQueries()[0]!.queryRunner).toBe(manager.queryRunner);

            // keep the shared fixture unchanged for the other cases.
            await manager.getRepository(UserAttribute).delete({ userId: beta.id, name: 'tokenUrl' });
        });
    });

    describe('reference differing from its column', () => {
        const buildAccounts = () => dataSource.getRepository(Account)
            .createQueryBuilder('account')
            .where('account.code IN (:...codes)', { codes: ['acme', 'zeta'] })
            .orderBy('account.label', 'ASC');

        it('should filter on the stored parent column', async () => {
            const queryBuilder = buildAccounts();
            const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [setting].map((item) => keyTableResolver(item))) });

            adapter.execute(defineQuery<ObjectLiteral>({ filters: eq('color', 'blue') }));

            const entities = await queryBuilder.getMany();

            expect(entities.map((entity) => entity.label)).toEqual(['Zeta']);
        });

        it('should add the reference for the load and strip it again', async () => {
            const queryBuilder = buildAccounts();
            const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [setting].map((item) => keyTableResolver(item))) });
            const output = adapter.execute(defineQuery<ObjectLiteral>({ fields: ['label', 'color'] }));
            const entities = await queryBuilder.getMany();

            await output.hydrate(entities);

            expect(entities.map((entity) => ({ ...entity }))).toEqual([
                { label: 'Acme', color: 'red' },
                { label: 'Zeta', color: 'blue' },
            ]);
        });

        it('should select a select: false reference under an alias-wide select', async () => {
            const queryBuilder = dataSource.getRepository(Vault)
                .createQueryBuilder('vault')
                .orderBy('vault.label', 'ASC');
            const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [keyTableResolver(setting)]) });
            const output = adapter.execute(defineQuery<ObjectLiteral>({}));
            const entities = await queryBuilder.getMany();

            await output.hydrate(entities);

            expect(entities.map((entity) => ({ ...entity, id: undefined }))).toEqual([
                {
                    label: 'Acme vault', 
                    color: 'red', 
                    id: undefined, 
                },
                {
                    label: 'Zeta vault', 
                    color: 'blue', 
                    id: undefined, 
                },
            ]);
            expect(entities.every((entity) => !('code' in entity))).toBe(true);
        });

        describe('of an included relation', () => {
            // the settings of a vault, or of a vault key, both keyed by
            // their code like an account's.
            const vault = (queryBuilder: SelectQueryBuilder<any>) => serveKeysOf(queryBuilder, [Vault, [keyTableResolver(setting)]]);

            const buildVaultKeys = () => dataSource.getRepository(VaultKey)
                .createQueryBuilder('vaultKey')
                .orderBy('vaultKey.label', 'ASC');

            const buildQuery = (fields: string[]) => new Query({
                relations: new Relations([new Relation('vault')]),
                fields: new Fields(fields.map((name) => new Field(name))),
            });

            const vaults = (entities: VaultKey[]) => entities.map((entity) => entity.vault && definedKeys(entity.vault)
                .filter((key) => key !== 'id')
                .map((key) => [key, (entity.vault as ObjectLiteral)[key]]));

            it('should select a select: false reference under the alias-wide select of the join', async () => {
                // without fields the caller's select is kept; a root
                // column replaces it. Either way the relation is
                // selected whole.
                for (const fields of [[], ['label']]) {
                    const queryBuilder = buildVaultKeys();
                    const adapter = new TypeormAdapter({ queryBuilder, ...vault(queryBuilder) });
                    const output = adapter.execute(buildQuery(fields));
                    const entities = await queryBuilder.getMany();

                    await output.hydrate(entities);

                    expect(entities.map((entity) => entity.label)).toEqual(['one', 'three', 'two']);
                    expect(vaults(entities)).toEqual([
                        [['color', 'red'], ['label', 'Acme vault']],
                        null,
                        [['color', 'blue'], ['label', 'Zeta vault']],
                    ]);
                }
            });

            it('should keep a hidden reference the onJoin hook of the relation selects', async () => {
                // without fields the caller's select is kept; a root
                // column replaces it.
                for (const fields of [[], ['label']]) {
                    const queryBuilder = buildVaultKeys();
                    let joined = '';
                    const adapter = new TypeormAdapter({
                        queryBuilder,
                        relations: {
                            onJoin: (path, alias, builder) => {
                                if (path !== 'vault') {
                                    return;
                                }

                                joined = alias;
                                builder.addSelect(`${alias}.code`);
                            },
                        },
                        ...vault(queryBuilder),
                    });
                    const output = adapter.execute(buildQuery(fields));
                    const entities = await queryBuilder.getMany();

                    await output.hydrate(entities);

                    expect(queryBuilder.expressionMap.selects.filter((select) => select.selection === `${joined}.code`))
                        .toHaveLength(1);
                    expect(vaults(entities)).toEqual([
                        [['code', 'acme'], ['color', 'red'], ['label', 'Acme vault']],
                        null,
                        [['code', 'zeta'], ['color', 'blue'], ['label', 'Zeta vault']],
                    ]);
                }
            });

            it('should strip the hidden reference of the relation when the root appends one of its name', async () => {
                const queryBuilder = buildVaultKeys();
                const adapter = new TypeormAdapter({
                    queryBuilder,
                    ...serveKeysOf(queryBuilder, [VaultKey, [keyTableResolver(setting)]], [Vault, [keyTableResolver(setting)]]),
                });
                const output = adapter.execute(buildQuery(['label', 'color']));
                const entities = await queryBuilder.getMany();

                await output.hydrate(entities);

                expect(entities.map((entity) => definedKeys(entity))).toEqual([
                    ['color', 'label', 'vault'],
                    ['color', 'label', 'vault'],
                    ['color', 'label', 'vault'],
                ]);
                expect(entities.map((entity) => (entity as ObjectLiteral).color)).toEqual(['blue', null, 'red']);
                expect(vaults(entities)).toEqual([
                    [['color', 'red'], ['label', 'Acme vault']],
                    null,
                    [['color', 'blue'], ['label', 'Zeta vault']],
                ]);
            });

            it('should keep the hidden reference on an entity the root selecting its name shares', async () => {
                // a caller sharing an entity between the root and the
                // relation (an identity map, say): the root reads its
                // visible `code` on its own.
                const queryBuilder = buildVaultKeys();
                const adapter = new TypeormAdapter({ queryBuilder, ...vault(queryBuilder) });
                const output = adapter.execute(buildQuery([]));
                const entities = await queryBuilder.getMany();
                const one = entities[0]!;

                one.vault = one as unknown as Vault;

                await output.hydrate(entities);

                expect(one).toMatchObject({ code: 'zeta', color: 'blue' });
            });
        });

        it('should keep a requested reference', async () => {
            const queryBuilder = buildAccounts();
            const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [setting].map((item) => keyTableResolver(item))) });
            const output = adapter.execute(defineQuery<ObjectLiteral>({ fields: ['code', 'color'] }));
            const entities = await queryBuilder.getMany();

            await output.hydrate(entities);

            expect(entities.map((entity) => ({ ...entity }))).toEqual([
                { code: 'acme', color: 'red' },
                { code: 'zeta', color: 'blue' },
            ]);
        });
    });

    describe('hidden value column and null-scoped rows', () => {
        const secret : TypeormKeyTableResolverOptions<AccountSecret> = {
            target: AccountSecret,
            foreignKey: 'accountCode',
            reference: 'code',
            condition: eq('scope', null),
            keys: ['apiKey'],
            decode: (row) => row.value,
            encode: (operand) => (typeof operand === 'string' ? { value: operand } : undefined),
        };

        const buildAccounts = () => dataSource.getRepository(Account)
            .createQueryBuilder('account')
            .where('account.code IN (:...codes)', { codes: ['acme', 'zeta'] })
            .orderBy('account.label', 'ASC');

        it('should hydrate a select: false value column of a null-scoped row', async () => {
            const queryBuilder = buildAccounts();
            const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [secret].map((item) => keyTableResolver(item))) });
            const output = adapter.execute(defineQuery<ObjectLiteral>({ fields: ['label', 'apiKey'] }));
            const entities = await queryBuilder.getMany();

            await output.hydrate(entities);

            expect(entities.map((entity) => ({ ...entity }))).toEqual([
                { label: 'Acme', apiKey: 'live' },
                { label: 'Zeta', apiKey: null },
            ]);
        });

        it('should filter on a null descriptor equality as is null', async () => {
            const labels = async (condition: string | null) => {
                const queryBuilder = buildAccounts();
                const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [secret].map((item) => keyTableResolver(item))) });

                adapter.execute(defineQuery<ObjectLiteral>({ filters: eq('apiKey', condition) }));

                return (await queryBuilder.getMany()).map((entity) => entity.label);
            };

            expect(await labels('live')).toEqual(['Acme']);
            expect(await labels('staging')).toEqual([]);
            expect(await labels(null)).toEqual(['Zeta']);
        });

        const readAndFilter = async (table: TypeormKeyTableResolverOptions<AccountSecret>, value: string) => {
            const queryBuilder = buildAccounts();
            const output = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [table].map((item) => keyTableResolver(item))) })
                .execute(defineQuery<ObjectLiteral>({ fields: ['label', 'apiKey'] }));
            const entities = await queryBuilder.getMany();

            await output.hydrate(entities);

            const filtered = buildAccounts();

            new TypeormAdapter({ queryBuilder: filtered, ...serveKeys(filtered, [table].map((item) => keyTableResolver(item))) })
                .execute(defineQuery<ObjectLiteral>({ filters: eq('apiKey', value) }));

            return {
                read: entities.map((entity) => ({ ...entity })),
                filtered: (await filtered.getMany()).map((entity) => entity.label),
            };
        };

        it('should read and filter through an and() descriptor condition with a null equality', async () => {
            const output = await readAndFilter({
                ...secret,
                condition: and(eq('name', 'apiKey'), eq('scope', null)),
            }, 'live');

            expect(output.read).toEqual([
                { label: 'Acme', apiKey: 'live' },
                { label: 'Zeta', apiKey: null },
            ]);
            expect(output.filtered).toEqual(['Acme']);
        });

        it('should read and filter through an in() descriptor condition', async () => {
            const output = await readAndFilter({
                ...secret,
                condition: inArray('scope', ['staging', 'preview']),
            }, 'zeta-staging');

            expect(output.read).toEqual([
                { label: 'Acme', apiKey: 'staging' },
                { label: 'Zeta', apiKey: 'zeta-staging' },
            ]);
            expect(output.filtered).toEqual(['Zeta']);
        });
    });

    describe('single-table-inheritance targets', () => {
        const entry : TypeormKeyTableResolverOptions<AccountPublicEntry> = {
            target: AccountPublicEntry,
            foreignKey: 'accountCode',
            reference: 'code',
            keys: ['motto'],
            decode: (row) => row.value,
            encode: (operand) => (typeof operand === 'string' ? { value: operand } : undefined),
        };

        const buildAccounts = () => dataSource.getRepository(Account)
            .createQueryBuilder('account')
            .where('account.code IN (:...codes)', { codes: ['acme', 'zeta'] })
            .orderBy('account.label', 'ASC');

        it('should filter only the rows of the target child entity', async () => {
            const labels = async (value: string | null) => {
                const queryBuilder = buildAccounts();

                new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [entry].map((item) => keyTableResolver(item))) })
                    .execute(defineQuery<ObjectLiteral>({ filters: eq('motto', value) }));

                return (await queryBuilder.getMany()).map((entity) => entity.label);
            };

            expect(await labels('hello')).toEqual(['Acme']);
            expect(await labels('hidden')).toEqual([]);
            expect(await labels(null)).toEqual(['Zeta']);
        });

        it('should hydrate only the rows of the target child entity', async () => {
            const queryBuilder = buildAccounts();
            const output = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [entry].map((item) => keyTableResolver(item))) })
                .execute(defineQuery<ObjectLiteral>({ fields: ['label', 'motto'] }));
            const entities = await queryBuilder.getMany();

            await output.hydrate(entities);

            expect(entities.map((entity) => ({ ...entity }))).toEqual([
                { label: 'Acme', motto: 'hello' },
                { label: 'Zeta', motto: null },
            ]);
        });
    });

    describe('soft-deleted key-value rows', () => {
        const buildAccounts = () => dataSource.getRepository(Account)
            .createQueryBuilder('account')
            .orderBy('account.label', 'ASC');

        const labels = async (
            condition: Parameters<typeof eq>[1] | null,
            queryBuilder = buildAccounts(),
        ) => {
            const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [setting].map((item) => keyTableResolver(item))) });

            adapter.execute(defineQuery<ObjectLiteral>({ filters: eq('color', condition) }));

            return (await queryBuilder.getMany()).map((entity) => entity.label);
        };

        it('should not match a soft-deleted row', async () => {
            expect(await labels('gray')).toEqual([]);
        });

        it('should treat a soft-deleted row as absent for null', async () => {
            expect(await labels(null)).toEqual(['Omega']);
        });

        it('should not hydrate a soft-deleted row', async () => {
            const queryBuilder = buildAccounts();
            const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [setting].map((item) => keyTableResolver(item))) });
            const output = adapter.execute(defineQuery<ObjectLiteral>({ fields: ['label', 'color'] }));
            const entities = await queryBuilder.getMany();

            await output.hydrate(entities);

            expect(entities.map((entity) => ({ ...entity }))).toEqual([
                { label: 'Acme', color: 'red' },
                { label: 'Omega', color: null },
                { label: 'Zeta', color: 'blue' },
            ]);
        });

        it('should read withDeleted at execute(), like the filters', async () => {
            // the filters rendered their soft-delete clause at execute(): a
            // later withDeleted() must not make hydrate() read other rows.
            const queryBuilder = buildAccounts();
            const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [setting].map((item) => keyTableResolver(item))) });
            const output = adapter.execute(defineQuery<ObjectLiteral>({ fields: ['label', 'color'] }));

            queryBuilder.withDeleted();

            const entities = await queryBuilder.getMany();

            await output.hydrate(entities);

            expect(entities.map((entity) => ({ ...entity }))).toEqual([
                { label: 'Acme', color: 'red' },
                { label: 'Omega', color: null },
                { label: 'Zeta', color: 'blue' },
            ]);
        });

        it('should read soft-deleted rows with a withDeleted builder', async () => {
            expect(await labels('gray', buildAccounts().withDeleted())).toEqual(['Omega']);

            const queryBuilder = buildAccounts().withDeleted();
            const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [setting].map((item) => keyTableResolver(item))) });
            const output = adapter.execute(defineQuery<ObjectLiteral>({ fields: ['color'] }));
            const entities = await queryBuilder.getMany();

            await output.hydrate(entities);

            expect(entities.map((entity) => ({ ...entity }))).toEqual([
                { color: 'red' },
                { color: 'gray' },
                { color: 'blue' },
            ]);
        });
    });

    it('should add the reference to a caller-owned select and strip it again', async () => {
        const queryBuilder = build().select(['user.first_name']);
        const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [internal].map((item) => keyTableResolver(item))) });
        const output = adapter.execute(defineQuery<ObjectLiteral>({}));
        const entities = await queryBuilder.getMany() as HydratedUser[];

        await output.hydrate(entities);

        expect(entities.map((entity) => definedKeys(entity))).toEqual(
            entities.map(() => ['clientId', 'first_name', 'tokenUrl']),
        );

        for (const entity of entities) {
            expect(entity.clientId).toEqual(expected(entity.first_name, 'clientId'));
            expect(entity.tokenUrl).toEqual(expected(entity.first_name, 'tokenUrl'));
        }
    });

    it('should keep stripping an added reference when the adapter executes again', async () => {
        const queryBuilder = build().select(['user.first_name']);
        const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [internal].map((item) => keyTableResolver(item))) });

        for (let i = 0; i < 2; i++) {
            const output = adapter.execute(defineQuery<ObjectLiteral>({}));
            const entities = await queryBuilder.getMany();

            await output.hydrate(entities);

            expect(entities.map((entity) => definedKeys(entity))).toEqual(
                entities.map(() => ['clientId', 'first_name', 'tokenUrl']),
            );
        }
    });

    it('should keep a reference the caller selects after the adapter added it', async () => {
        const queryBuilder = build().select(['user.first_name']);
        const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [internal].map((item) => keyTableResolver(item))) });

        const read = async () => {
            const output = adapter.execute(defineQuery<ObjectLiteral>({}));
            const entities = await queryBuilder.getMany();

            await output.hydrate(entities);

            return entities;
        };

        const added = await read();

        expect(added.map((entity) => definedKeys(entity))).toEqual(
            added.map(() => ['clientId', 'first_name', 'tokenUrl']),
        );

        // the caller replaces the select, the reference included.
        queryBuilder.select(['user.first_name', 'user.id']);

        const selected = await read();

        expect(selected.map((entity) => definedKeys(entity))).toEqual(
            selected.map(() => ['clientId', 'first_name', 'id', 'tokenUrl']),
        );
        expect(queryBuilder.expressionMap.selects.map((select) => select.selection))
            .toEqual(['user.first_name', 'user.id']);
    });

    it('should hydrate the served field next to a joined include while paging', async () => {
        // a deterministic page: order by the reference (seeded in name order).
        const queryBuilder = build().orderBy('user.id', 'ASC');
        const adapter = new TypeormAdapter({ queryBuilder, ...serveKeys(queryBuilder, [internal].map((item) => keyTableResolver(item))) });
        const output = adapter.execute(defineQuery<ObjectLiteral>({
            fields: ['clientId'],
            relations: ['realm'],
            pagination: { limit: 2 },
        }));

        const [entities, total] = await queryBuilder.getManyAndCount() as [HydratedUser[], number];

        await output.hydrate(entities);

        expect(total).toEqual(4);
        expect(entities).toHaveLength(2);
        expect(entities.map((entity) => entity.clientId)).toEqual(['a1', 'b1']);
        expect(entities.map((entity) => entity.realm?.name ?? null)).toEqual(['kvrealm', null]);
        expect(entities.map((entity) => entity.id)).toEqual([undefined, undefined]);
    });

    it('should load the other served names next to every column for an exclusion', async () => {
        const entities = await load(new Query({ fields: new Fields([new Field('clientId', FieldOperator.EXCLUDE)]) }));

        expect(entities).toHaveLength(4);

        for (const entity of entities) {
            expect(entity.id).toBeDefined();
            expect(entity.email).toBeDefined();
            expect(entity.clientId).toBeUndefined();
            expect(entity.tokenUrl).toEqual(expected(entity.first_name, 'tokenUrl'));
        }

        expect(sideQueries()[0]!.parameters).toContain('tokenUrl');
        expect(sideQueries()[0]!.parameters).not.toContain('clientId');
    });

    it('should refuse a reference inside an embedded', () => {
        let error : unknown;

        try {
            // eslint-disable-next-line no-new
            new TypeormAdapter({
                queryBuilder: build(),
                keyResolvers: { user: [keyTableResolver({ ...internal, reference: 'profile.firstName' })] },
            });
        } catch (e) {
            error = e;
        }

        expect(isBaseError(error)).toBe(true);
        expect((error as { feature?: string }).feature).toEqual('key-value:embedded-reference');
    });

    it('should refuse a key of records with a composite primary key without reference when it is read', async () => {
        const unconnected = await createUnconnectedDataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: [Shipment, Parcel],
        });
        const queryBuilder = unconnected.getRepository(Shipment).createQueryBuilder('shipment');
        const adapter = new TypeormAdapter({
            queryBuilder,
            ...serveKeys(queryBuilder, [keyTableResolver({ ...internal, target: Parcel } as TypeormKeyTableResolverOptions)]),
        });

        expect(() => adapter.execute(defineQuery<ObjectLiteral>({ fields: ['clientId'] })))
            .toThrow(expect.objectContaining({ code: ErrorCode.FEATURE_UNSUPPORTED, feature: 'key-value:composite-key' }));
    });

    it('should refuse a foreign key that is a relation, not a column property', async () => {
        const unconnected = await createUnconnectedDataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: [Account, AccountFlag, User, UserAttribute, Realm, Role, RoleDetail],
        });

        const attempt = (queryBuilder: () => unknown, table: TypeormKeyTableResolverOptions) => {
            try {
                // eslint-disable-next-line no-new
                new TypeormAdapter({ queryBuilder: queryBuilder() as any, keyResolvers: { record: [keyTableResolver(table)] } });
            } catch (e) {
                return e;
            }

            return undefined;
        };

        const errors = [
            // a relation-only join column: no own property to read.
            attempt(
                () => unconnected.getRepository(Account).createQueryBuilder('account'),
                {
                    ...setting,
                    target: AccountFlag,
                    foreignKey: 'account',
                    reference: undefined,
                } as TypeormKeyTableResolverOptions,
            ),
            // a relation next to its own column: the column is `userId`.
            attempt(
                () => unconnected.getRepository(User).createQueryBuilder('user'),
                { ...internal, foreignKey: 'user' } as TypeormKeyTableResolverOptions,
            ),
        ];

        for (const error of errors) {
            expect(isBaseError(error)).toBe(true);
            expect((error as { code?: string }).code).toEqual(ErrorCode.FEATURE_UNSUPPORTED);
            expect((error as { feature?: string }).feature).toEqual('key-value:relation-foreign-key');
        }
    });

    it('should refuse a key column that is a relation, not a column property', () => {
        let error : unknown;

        try {
            // eslint-disable-next-line no-new
            new TypeormAdapter({
                queryBuilder: build(),
                keyResolvers: { user: [keyTableResolver({ ...internal, keyColumn: 'user' })] },
            });
        } catch (e) {
            error = e;
        }

        expect(isBaseError(error)).toBe(true);
        expect((error as { feature?: string }).feature).toEqual('key-value:relation-key-column');
    });

    it('should refuse a dotted foreign key, key column or value column', () => {
        for (const property of ['foreignKey', 'keyColumn', 'valueColumn']) {
            let error : unknown;

            try {
                // eslint-disable-next-line no-new
                new TypeormAdapter({
                    queryBuilder: build(),
                    keyResolvers: { user: [keyTableResolver({ ...internal, [property]: 'meta.parentId' })] },
                });
            } catch (e) {
                error = e;
            }

            expect(isBaseError(error)).toBe(true);
            expect((error as { code?: string }).code).toEqual(ErrorCode.FEATURE_UNSUPPORTED);
            expect((error as { feature?: string }).feature).toEqual('key-value:embedded-column');
        }
    });

    it('should never mount an excluded key of a whole-prefix read, without narrowing the load by it', async () => {
        const open : TypeormKeyTableResolverOptions<UserAttribute> = {
            ...internal,
            keys: undefined,
            prefix: 'extras',
        };

        const entities = await load(new Query({
            fields: new Fields([
                new Field('first_name'),
                new Field('extras'),
                new Field('extras.tokenUrl', FieldOperator.EXCLUDE),
            ]),
        }), [open]);
        const side = sideQueries();

        expect(side).toHaveLength(1);
        // a `not in` would drop a case variant under a case-insensitive
        // collation: the mount subtracts the exact name instead.
        expect(side[0]!.query).not.toMatch(/NOT IN/i);
        expect(side[0]!.parameters).not.toContain('tokenUrl');

        // a prefix fills no name: a missing row stays unset.
        for (const entity of entities) {
            expect(entity.extras.clientId ?? null).toEqual(expected(entity.first_name, 'clientId'));
            expect(entity.extras.tokenUrl).toBeUndefined();
        }
    });
});
