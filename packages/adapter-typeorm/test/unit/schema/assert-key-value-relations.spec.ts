/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { defineSchema, eq } from '@rapiq/core';
import type { SchemaOptions } from '@rapiq/core';
import type { DataSource } from 'typeorm';
import type { TypeormKeyTableResolverOptions } from '../../../src';
import { SchemaEntityMismatchError, assertSchemaMatchesEntity, keyTableResolver } from '../../../src';
import { createUnconnectedDataSource } from '../../data/factory';
import { User } from '../../data/entity/user';
import { UserAttribute } from '../../data/entity/user-attribute';

function createTable(relation: string) : TypeormKeyTableResolverOptions<UserAttribute> {
    return {
        target: UserAttribute,
        foreignKey: 'userId',
        condition: eq('kind', 'custom'),
        prefix: relation,
        decode: (row) => row.value,
        encode: (operand) => ({ value: String(operand) }),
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

describe('src/schema/assert.ts (key-value relations)', () => {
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
        { keyResolvers: keyValueTables?.map((item) => keyTableResolver(item)) },
    );

    it('should accept a key-value relation a nested mount serves', () => {
        expect(run({ relations: { allowed: ['attributes'], keyValue: ['attributes'] } }, [createTable('attributes')])).not.toThrow();
    });

    it('should accept a key-value relation that is no entity relation when a mount serves it', () => {
        expect(run({
            fields: { allowed: ['id', 'extras.department'] },
            filters: { allowed: ['extras.department', 'extras.app.theme'] },
            relations: { allowed: ['extras'], keyValue: ['extras'] },
        }, [createTable('extras')])).not.toThrow();
    });

    it('should report a key-value relation no mount serves', () => {
        expect(grabKeys(run({ relations: { allowed: ['attributes'], keyValue: ['attributes'] } }))).toEqual(['user.relations.keyValue:attributes']);

        // a flat mount over the same entity does not serve it.
        const internal : TypeormKeyTableResolverOptions<UserAttribute> = {
            ...createTable('attributes'),
            condition: eq('kind', 'internal'),
            prefix: undefined,
            keys: ['clientId'],
        };

        expect(grabKeys(run({
            fields: { allowed: ['id', 'clientId'] },
            relations: { allowed: ['attributes'], keyValue: ['attributes'] },
        }, [internal]))).toEqual(['user.relations.keyValue:attributes']);
    });

    it('should report a nested mount whose relation is not key-value', () => {
        expect(grabKeys(run({ relations: { allowed: ['attributes'] } }, [createTable('attributes')]))).toEqual(['UserAttribute.mount:attributes']);
    });

    it('should report a nested mount whose relation shares the name of a column', () => {
        expect(grabKeys(run({ relations: { allowed: ['id'], keyValue: ['id'] } }, [createTable('id')]))).toEqual(['UserAttribute.mount:id']);
        expect(grabKeys(run({ relations: { allowed: ['profile'], keyValue: ['profile'] } }, [createTable('profile')])))
            .toContain('UserAttribute.mount:profile');
    });

    it('should report both sides of a mismatched relation name', () => {
        expect(grabKeys(run({ relations: { allowed: ['attributes', 'extras'], keyValue: ['attributes'] } }, [createTable('extras')])).sort()).toEqual([
            'UserAttribute.mount:extras',
            'user.relations.keyValue:attributes',
        ]);
    });

    it('should report a key-value key in sorts and indexes', () => {
        expect(grabKeys(run({
            sorts: { allowed: ['id', 'attributes.department'], default: { 'attributes.location': 'ASC' } },
            relations: { allowed: ['attributes'], keyValue: ['attributes'] },
        }, [createTable('attributes')])).sort()).toEqual([
            'attributes.department',
            'attributes.location',
        ]);

        expect(grabKeys(run({
            indexes: [['attributes.department']],
            relations: { allowed: ['attributes'], keyValue: ['attributes'] },
        }, [createTable('attributes')]))).toEqual(['attributes.department']);
    });

    it('should report a relation below a key-value relation', () => {
        expect(grabKeys(run({
            relations: {
                allowed: ['attributes', 'attributes.user'],
                keyValue: ['attributes'],
            },
        }, [createTable('attributes')]))).toEqual(['attributes.user']);
    });

    it('should still report an unknown relation that is not key-value', () => {
        expect(grabKeys(run({ relations: { allowed: ['attributes', 'extras'], keyValue: ['attributes'] } }, [createTable('attributes')]))).toEqual(['extras']);
    });
});
