/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    and,
    defineComputedKey,
    defineRemoteKey,
    defineSchema,
    eq,
} from '@rapiq/core';
import type { ObjectLiteral, SchemaOptions } from '@rapiq/core';
import type { DataSource } from 'typeorm';
import type { TypeormKeyTableResolverOptions } from '../../../src';
import {
    SchemaEntityIndexMismatchError,
    SchemaEntityMismatchError,
    assertSchemaMatchesEntity,
    defineSchemaWithEntity,
    keyTableResolver,
} from '../../../src';
import { createUnconnectedDataSource } from '../../data/factory';
import {
    Account,
    AccountFlag,
    AccountSecret,
    Badge,
} from '../../data/entity/account';
import { User } from '../../data/entity/user';
import { UserAttribute } from '../../data/entity/user-attribute';

function createTable(
    overrides: Partial<TypeormKeyTableResolverOptions<UserAttribute>> = {},
) : TypeormKeyTableResolverOptions<UserAttribute> {
    return {
        target: UserAttribute,
        foreignKey: 'userId',
        condition: eq('kind', 'internal'),
        keys: ['clientId', 'tokenUrl'],
        decode: (row) => row.value,
        encode: (operand) => ({ value: String(operand) }),
        ...overrides,
    };
}

function grabKeys(fn: () => void) : string[] {
    try {
        fn();
    } catch (e) {
        expect(e).toBeInstanceOf(SchemaEntityMismatchError);

        return (e as SchemaEntityMismatchError).keys;
    }

    throw new Error('Expected a SchemaEntityMismatchError to be thrown.');
}

describe('src/schema/assert.ts (key-value tables)', () => {
    let dataSource : DataSource;

    beforeAll(async () => {
        dataSource = await createUnconnectedDataSource();
    });

    const run = (
        options: SchemaOptions,
        keyValueTables?: TypeormKeyTableResolverOptions<any>[],
    ) => () => assertSchemaMatchesEntity(
        defineSchema({ name: 'user', ...options }),
        dataSource.getMetadata(User),
        { keyResolvers: { user: (keyValueTables ?? []).map((item) => keyTableResolver(item)) } },
    );

    it('should accept served names in fields and filters only with the table', () => {
        const options : SchemaOptions = {
            fields: { allowed: ['id', 'clientId'] },
            filters: { allowed: ['clientId', 'tokenUrl'] },
        };

        expect(run(options, [createTable()])).not.toThrow();
        expect(grabKeys(run(options))).toEqual(['clientId', 'tokenUrl']);
    });

    it('should accept the names of the declared keys of the schema', () => {
        const schema = defineSchema({ name: 'user', fields: { allowed: ['id', 'fullName', 'weather.*'] } });
        const keyResolvers = { user: [defineComputedKey({ name: 'fullName', compute: () => null }), defineRemoteKey({ name: 'weather.*', fetch: () => new Map() })] };

        expect(() => assertSchemaMatchesEntity(schema, dataSource.getMetadata(User), { keyResolvers })).not.toThrow();
        expect(grabKeys(() => assertSchemaMatchesEntity(schema, dataSource.getMetadata(User)))).toEqual(['fullName', 'weather.*']);
    });

    it('should accept the names of the keys the schema declares itself, a derived schema passing them through', () => {
        const keyResolvers = [defineComputedKey({ name: 'fullName', compute: () => null }), defineRemoteKey({ name: 'weather.*', fetch: () => new Map() })];
        const schema = defineSchemaWithEntity<any>(User, dataSource, {
            name: 'user',
            fields: { allowed: ['id', 'fullName', 'weather.*'] },
            keyResolvers,
        });

        expect(schema.keyResolvers).toEqual(keyResolvers);
        expect(() => assertSchemaMatchesEntity(schema, dataSource.getMetadata(User))).not.toThrow();
    });

    it('should accept a served prefix as a whole-prefix read of the fields, never as a filter key', () => {
        const keyResolvers = { user: [defineRemoteKey({ name: 'weather.*', fetch: () => new Map() })] };
        const fields = defineSchema({
            name: 'user',
            fields: { default: ['id', 'weather'], allowed: ['id', 'weather', 'weather.*'] },
        });
        const filters = defineSchema({
            name: 'user',
            fields: { allowed: ['id', 'weather.*'] },
            filters: { allowed: ['weather'], default: eq('weather', 'x') },
        });

        expect(() => assertSchemaMatchesEntity(fields, dataSource.getMetadata(User), { keyResolvers })).not.toThrow();
        expect(grabKeys(() => assertSchemaMatchesEntity(filters, dataSource.getMetadata(User), { keyResolvers }))).toEqual(['weather']);
    });

    it('should accept the data source overload with options', () => {
        const schema = defineSchema({
            name: 'user',
            filters: { allowed: ['clientId'] },
        });

        expect(() => assertSchemaMatchesEntity(
            schema,
            User,
            dataSource,
            { keyResolvers: { user: [keyTableResolver(createTable())] } },
        )).not.toThrow();
    });

    it('should accept a served name in a filters default', () => {
        expect(run({ filters: { default: eq('clientId', 'a') } }, [createTable()]))
            .not.toThrow();
    });

    it('should report a served name in sorts, and in indexes when no index of its table backs it', () => {
        expect(grabKeys(run({ sorts: { allowed: ['clientId'] } }, [createTable()])))
            .toEqual(['clientId']);
        // the table's unique (kind, name, userId) leads with no value
        // column: a filter on the value is no index read (#1085).
        expect(run({ indexes: [['clientId']] }, [createTable()]))
            .toThrow(SchemaEntityIndexMismatchError);
    });

    it('should report a served name missing from both allow-lists', () => {
        expect(grabKeys(run({
            fields: { allowed: ['id', 'clientId'] },
            filters: { allowed: ['clientId'] },
        }, [createTable({ keys: ['clientId', 'tokenUrl'] })])))
            .toEqual(['tokenUrl']);
    });

    it('should skip coverage when an allow-list is unset', () => {
        expect(run({ filters: { allowed: ['clientId'] } }, [createTable()])).not.toThrow();
    });

    it('should skip coverage of a prefix, which serves no closed names', () => {
        expect(run({
            fields: { allowed: ['id', 'extras.*'] },
            filters: { allowed: ['id'] },
        }, [createTable({ keys: undefined, prefix: 'extras' })])).not.toThrow();
    });

    it('should report a prefix no wildcard entry admits', () => {
        expect(grabKeys(run({ fields: { allowed: ['id'] } }, [createTable({ keys: undefined, prefix: 'extras' })]))).toEqual(['UserAttribute.mount:extras']);
    });

    it('should report a wildcard entry neither a column nor a prefix serves', () => {
        expect(grabKeys(run({ fields: { allowed: ['id', 'extras.*'] } }))).toEqual(['extras.*']);
    });

    it('should report a prefix mount that shadows a column', () => {
        expect(grabKeys(run({ fields: { allowed: ['id.*'] } }, [createTable({ keys: undefined, prefix: 'id' })])))
            .toContain('UserAttribute.mount:id');
    });

    it('should report a key below a served prefix in sorts, and in indexes when no index of its table backs it', () => {
        const prefix = createTable({ keys: undefined, prefix: 'extras' });

        expect(grabKeys(run({
            fields: { allowed: ['id', 'extras.*'] },
            sorts: { allowed: ['id', 'extras.department'] },
        }, [prefix]))).toEqual(['extras.department']);
        // the table's unique (kind, name, userId) leads with no value
        // column (#1085).
        expect(run({
            fields: { allowed: ['id', 'extras.*'] },
            indexes: [['extras.department']],
        }, [prefix])).toThrow(SchemaEntityIndexMismatchError);
    });

    it('should report a served name that is also a column or relation', () => {
        expect(grabKeys(run({}, [createTable({ keys: ['email'] })])))
            .toEqual(['email']);
        expect(grabKeys(run({}, [createTable({ keys: ['realm'] })])))
            .toEqual(['realm']);
    });

    it('should report table properties missing on the target', () => {
        expect(grabKeys(run({}, [createTable({ foreignKey: 'nope' })])))
            .toEqual(['UserAttribute.nope']);
        expect(grabKeys(run({}, [createTable({ keyColumn: 'nope' })])))
            .toEqual(['UserAttribute.nope']);
        expect(grabKeys(run({}, [createTable({ valueColumn: 'nope' })])))
            .toEqual(['UserAttribute.nope']);
        expect(grabKeys(run({}, [createTable({ filterColumn: 'nope' })])))
            .toEqual(['UserAttribute.nope']);
        expect(run({}, [createTable({ filterColumn: 'valueHash' })])).not.toThrow();
        expect(grabKeys(run({}, [createTable({ condition: and(eq('kind', 'internal'), eq('nope', 1)) })])))
            .toEqual(['UserAttribute.nope']);
    });

    it('should report an unknown reference, and refuse a resolver without keys or prefix', () => {
        expect(grabKeys(run({}, [createTable({ reference: 'nope' })])))
            .toEqual(['User.nope']);
        expect(() => keyTableResolver(createTable({ keys: undefined }))).toThrow(AdapterError);
    });

    it('should never serve a dotted name', () => {
        // a dotted name addresses a relation path: refused when the
        // resolver is declared.
        expect(() => keyTableResolver(createTable({ keys: ['a.b'] }))).toThrow(AdapterError);
    });

    it('should accept a served name through fields.default alone', () => {
        expect(run({ fields: { default: ['clientId'] } }, [createTable()]))
            .not.toThrow();
    });

    it('should accept the default column properties', () => {
        expect(run({}, [createTable({
            keyColumn: 'name',
            valueColumn: 'value',
            reference: 'id',
        })])).not.toThrow();
    });

    it('should report a foreign key that is a relation, not a column property', async () => {
        expect(grabKeys(run({}, [createTable({ foreignKey: 'user' })])))
            .toEqual(['UserAttribute.user']);

        const accounts = await createUnconnectedDataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: [Account, AccountFlag],
        });

        expect(grabKeys(() => assertSchemaMatchesEntity(
            defineSchema({ name: 'account' }),
            accounts.getMetadata(Account),
            {
                keyResolvers: {
                    account: [keyTableResolver({
                        target: AccountFlag,
                        foreignKey: 'account',
                        keys: ['color'],
                        decode: (row: ObjectLiteral) => row.value,
                        encode: (operand: unknown) => ({ value: String(operand) }),
                    })],
                },
            },
        ))).toEqual(['AccountFlag.account']);
    });

    it('should report a reference inside an embedded', () => {
        expect(grabKeys(run({}, [createTable({ reference: 'profile.firstName' })])))
            .toEqual(['User.reference']);
    });

    it('should report a default reference inside an embedded', async () => {
        const badges = await createUnconnectedDataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: [Badge, AccountSecret],
        });

        expect(grabKeys(() => assertSchemaMatchesEntity(
            defineSchema({ name: 'badge' }),
            badges.getMetadata(Badge),
            {
                keyResolvers: {
                    badge: [keyTableResolver({
                        target: AccountSecret,
                        foreignKey: 'accountCode',
                        keys: ['apiKey'],
                        decode: (row: ObjectLiteral) => row.value,
                        encode: (operand: unknown) => ({ value: String(operand) }),
                    })],
                },
            },
        ))).toEqual(['Badge.reference']);
    });

    it('should report a key column that is a relation, not a column property', () => {
        expect(grabKeys(run({}, [createTable({ keyColumn: 'user' })])))
            .toEqual(['UserAttribute.user']);
    });

    it('should report an unknown condition field', () => {
        expect(grabKeys(run({}, [createTable({ condition: and(eq('kind', 'internal'), eq('scope', null)) })])))
            .toEqual(['UserAttribute.scope']);
    });

    it('should report a dotted foreign key, key column or value column', () => {
        expect(grabKeys(run({}, [createTable({ foreignKey: 'meta.parentId' })])))
            .toEqual(['UserAttribute.meta.parentId']);
        expect(grabKeys(run({}, [createTable({ keyColumn: 'meta.name' })])))
            .toEqual(['UserAttribute.meta.name']);
        expect(grabKeys(run({}, [createTable({ valueColumn: 'meta.value' })])))
            .toEqual(['UserAttribute.meta.value']);
    });
});
