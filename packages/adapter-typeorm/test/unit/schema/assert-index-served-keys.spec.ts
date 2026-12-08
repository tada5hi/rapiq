/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    defineComputedKey,
    defineSchema,
    eq,
} from '@rapiq/core';
import type { SchemaOptions } from '@rapiq/core';
import { DataSource } from 'typeorm';
import type { TypeormKeyResolver, TypeormKeyTableResolverOptions } from '../../../src';
import {
    SchemaEntityIndexMismatchError,
    SchemaEntityMismatchError,
    assertSchemaMatchesEntity,
    keyTableResolver,
} from '../../../src';
import { Activity, ActivityTag } from '../../data/entity/activity';
import { Realm } from '../../data/entity/realm';
import { Role } from '../../data/entity/role';
import { RoleDetail } from '../../data/entity/role-detail';
import { User } from '../../data/entity/user';
import { UserAttribute } from '../../data/entity/user-attribute';
import {
    DuplicateUserSetting,
    HashedUserSetting,
    PartialUserSetting,
    UserSetting,
} from '../../data/entity/user-setting';

function settings(overrides: Partial<TypeormKeyTableResolverOptions<any>> = {}) : TypeormKeyTableResolverOptions<any> {
    return {
        target: UserSetting,
        foreignKey: 'userId',
        condition: eq('kind', 'setting'),
        keys: ['locale'],
        ...overrides,
    } as TypeormKeyTableResolverOptions<any>;
}

describe('src/schema/assert.ts (an index entry naming a served key, #1085)', () => {
    let dataSource : DataSource;

    beforeAll(async () => {
        dataSource = new DataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: [
                Role,
                RoleDetail,
                User,
                UserAttribute,
                Realm,
                Activity,
                ActivityTag,
                UserSetting,
                PartialUserSetting,
                DuplicateUserSetting,
                HashedUserSetting,
            ],
        });

        await (dataSource as unknown as { buildMetadatas: () => Promise<void> }).buildMetadatas();
    });

    const run = (options: SchemaOptions, resolvers?: TypeormKeyResolver[]) => () => assertSchemaMatchesEntity(
        defineSchema({ name: 'user', ...options }),
        dataSource.getMetadata(User),
        resolvers ? { keyResolvers: { user: resolvers } } : undefined,
    );

    it('should accept a served key backed by the side table\'s index', () => {
        expect(run({
            filters: { allowed: ['email', 'locale'] },
            indexes: [['locale']],
        }, [keyTableResolver(settings())])).not.toThrow();
    });

    it('should accept the wildcard entry of a served prefix backed by the side table\'s index', () => {
        expect(run({
            filters: { allowed: ['email', 'attributes.*'] },
            indexes: [['attributes.*']],
        }, [keyTableResolver(settings({ keys: undefined, prefix: 'attributes' }))])).not.toThrow();
    });

    it('should refuse a served key whose side table lacks a (key, value, condition) index', () => {
        expect(run({
            filters: { allowed: ['email', 'locale'] },
            indexes: [['locale']],
        }, [keyTableResolver(settings({ target: UserAttribute, condition: eq('kind', 'internal') }))]))
            .toThrow(SchemaEntityIndexMismatchError);
    });

    it('should accept a key below a served prefix as an entry of its own', () => {
        expect(run({
            filters: { allowed: ['email', 'attributes.*'] },
            indexes: [['attributes.locale']],
        }, [keyTableResolver(settings({ keys: undefined, prefix: 'attributes' }))])).not.toThrow();
    });

    it('should not count a partial index or one missing the value column', () => {
        for (const target of [PartialUserSetting, DuplicateUserSetting]) {
            expect(run({
                filters: { allowed: ['email', 'locale'] },
                indexes: [['locale']],
            }, [keyTableResolver(settings({ target }))])).toThrow(SchemaEntityIndexMismatchError);
        }
    });

    it('should look for the filter column in the side table\'s index, not the value column', () => {
        const indexes = { filters: { allowed: ['email', 'locale'] }, indexes: [['locale']] };

        expect(run(indexes, [keyTableResolver(settings({ target: HashedUserSetting, filterColumn: 'valueHash' }))])).not.toThrow();
        expect(run(indexes, [keyTableResolver(settings({ target: HashedUserSetting }))])).toThrow(SchemaEntityIndexMismatchError);
    });

    it('should refuse a served key next to a column in one index', () => {
        expect(run({
            filters: { allowed: ['email', 'locale'] },
            indexes: [['locale', 'email']],
        }, [keyTableResolver(settings())])).toThrow(SchemaEntityIndexMismatchError);
    });

    it('should refuse a served key without the key resolvers', () => {
        expect(run({
            filters: { allowed: ['email'] },
            indexes: [['locale']],
        })).toThrow(SchemaEntityMismatchError);
    });

    it('should refuse a key a generic resolver serves', () => {
        const contact = defineComputedKey({
            name: 'contact', 
            requires: ['email'], 
            compute: (record) => String(record.email), 
        });

        expect(run({
            filters: { allowed: ['email'] },
            indexes: [['contact']],
            keyResolvers: [contact],
        })).toThrow(SchemaEntityMismatchError);
    });
});
