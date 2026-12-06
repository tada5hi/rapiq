/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AdapterError, defineSchema } from '@rapiq/core';
import type { ObjectLiteral } from '@rapiq/core';
import type { DataSource } from 'typeorm';
import type { TypeormKeyTableResolverOptions } from '../../../src';
import {
    SchemaEntityMismatchError,
    TypeormAdapter,
    assertSchemaMatchesEntity,
    keyTableResolver,
} from '../../../src';
import { resolveKeyValueOwner } from '../../../src/adapter/key-value/owner';
import {
    Member,
    MemberFlag,
    MemberSetting,
    Team,
    Ticket,
    TicketNote,
} from '../../data/entity/member';
import { createUnconnectedDataSource } from '../../data/factory';

const codec = {
    decode: (row: ObjectLiteral) => row.value,
    encode: (operand: unknown) => ({ value: String(operand) }),
};

const settings : TypeormKeyTableResolverOptions = {
    target: MemberSetting,
    foreignKey: 'memberId',
    keys: ['locale', 'theme'],
    ...codec,
};

const flags : TypeormKeyTableResolverOptions = {
    target: MemberFlag,
    parent: Member,
    reference: 'code',
    foreignKey: 'memberCode',
    keys: ['badge'],
    ...codec,
};

const notes : TypeormKeyTableResolverOptions = {
    target: TicketNote,
    foreignKey: 'ticketId',
    parent: Ticket,
    keys: ['priority'],
    ...codec,
};

const tables = [settings, flags, notes];

function grabKeys(fn: () => void) : string[] {
    try {
        fn();
    } catch (e) {
        expect(e).toBeInstanceOf(SchemaEntityMismatchError);

        return (e as SchemaEntityMismatchError).keys;
    }

    throw new Error('Expected a SchemaEntityMismatchError to be thrown.');
}

describe('src/schema/assert.ts (key-value table owners)', () => {
    let dataSource : DataSource;

    beforeAll(async () => {
        dataSource = await createUnconnectedDataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: [Team, Member, MemberSetting, MemberFlag, Ticket, TicketNote],
        });
    });

    it('should infer the owner from the relation joined on the foreign key', () => {
        expect(resolveKeyValueOwner(dataSource, settings)).toBe(dataSource.getMetadata(Member));
        expect(resolveKeyValueOwner(dataSource, flags)).toBe(dataSource.getMetadata(Member));
        expect(resolveKeyValueOwner(dataSource, { ...notes, parent: undefined })).toBeUndefined();
    });

    it('should refuse a resolver whose owner neither a relation nor a parent names', () => {
        let error : unknown;

        try {
            // without an owner it would claim its keys on every root.
            // eslint-disable-next-line no-new
            new TypeormAdapter({
                queryBuilder: dataSource.createQueryBuilder(Ticket, 'ticket'),
                keyResolvers: [keyTableResolver({ ...notes, parent: undefined })],
            });
        } catch (e) {
            error = e;
        }

        expect(error).toBeInstanceOf(AdapterError);
        expect((error as AdapterError).feature).toEqual('key-value:owner');
        expect((error as AdapterError).message).toContain('TicketNote');
    });

    it('should prefer an explicit parent over the inferred owner', () => {
        expect(resolveKeyValueOwner(dataSource, { ...settings, parent: Ticket }))
            .toBe(dataSource.getMetadata(Ticket));
    });

    it('should ignore the tables of another owner', () => {
        expect(() => assertSchemaMatchesEntity(
            defineSchema({ name: 'ticket', fields: { allowed: ['id', 'title', 'priority'] } }),
            dataSource.getMetadata(Ticket),
            { keyResolvers: tables.map((item) => keyTableResolver(item)) },
        )).not.toThrow();
    });

    it('should check the tables of the entity it owns', () => {
        expect(() => assertSchemaMatchesEntity(
            defineSchema({ name: 'member', fields: { allowed: ['id', 'name', 'code', 'locale', 'theme', 'badge'] } }),
            dataSource.getMetadata(Member),
            { keyResolvers: tables.map((item) => keyTableResolver(item)) },
        )).not.toThrow();

        expect(grabKeys(() => assertSchemaMatchesEntity(
            defineSchema({
                name: 'member',
                fields: { allowed: ['id', 'name', 'code', 'locale', 'theme'] },
                filters: { allowed: ['id'] },
            }),
            dataSource.getMetadata(Member),
            { keyResolvers: tables.map((item) => keyTableResolver(item)) },
        ))).toEqual(['badge']);

        expect(grabKeys(() => assertSchemaMatchesEntity(
            defineSchema({ name: 'member' }),
            dataSource.getMetadata(Member),
            { keyResolvers: [{ ...settings, keys: ['code'] }].map((item) => keyTableResolver(item)) },
        ))).toEqual(['code']);
    });
});
