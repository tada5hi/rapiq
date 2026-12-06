/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { defineKeyResolvers, defineSchema } from '@rapiq/core';
import type { ObjectLiteral } from '@rapiq/core';
import type { DataSource } from 'typeorm';
import type { TypeormKeyTableResolverOptions } from '../../../src';
import {
    SchemaEntityMismatchError,
    assertSchemaMatchesEntity,
    keyTableResolver,
} from '../../../src';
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
    reference: 'code',
    foreignKey: 'memberCode',
    keys: ['badge'],
    ...codec,
};

const notes : TypeormKeyTableResolverOptions = {
    target: TicketNote,
    foreignKey: 'ticketId',
    keys: ['priority'],
    ...codec,
};

const resolvers = defineKeyResolvers({
    member: [keyTableResolver(settings), keyTableResolver(flags)],
    ticket: [keyTableResolver(notes)],
});

function grabKeys(fn: () => void) : string[] {
    try {
        fn();
    } catch (e) {
        expect(e).toBeInstanceOf(SchemaEntityMismatchError);

        return (e as SchemaEntityMismatchError).keys;
    }

    throw new Error('Expected a SchemaEntityMismatchError to be thrown.');
}

describe('src/schema/assert.ts (key-value tables by schema)', () => {
    let dataSource : DataSource;

    beforeAll(async () => {
        dataSource = await createUnconnectedDataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: [Team, Member, MemberSetting, MemberFlag, Ticket, TicketNote],
        });
    });

    it('should ignore the tables of another schema', () => {
        expect(() => assertSchemaMatchesEntity(
            defineSchema({ name: 'ticket', fields: { allowed: ['id', 'title', 'priority'] } }),
            dataSource.getMetadata(Ticket),
            { keyResolvers: resolvers },
        )).not.toThrow();
    });

    it('should check the tables registered under the schema', () => {
        expect(() => assertSchemaMatchesEntity(
            defineSchema({ name: 'member', fields: { allowed: ['id', 'name', 'code', 'locale', 'theme', 'badge'] } }),
            dataSource.getMetadata(Member),
            { keyResolvers: resolvers },
        )).not.toThrow();

        expect(grabKeys(() => assertSchemaMatchesEntity(
            defineSchema({
                name: 'member',
                fields: { allowed: ['id', 'name', 'code', 'locale', 'theme'] },
                filters: { allowed: ['id'] },
            }),
            dataSource.getMetadata(Member),
            { keyResolvers: resolvers },
        ))).toEqual(['badge']);

        expect(grabKeys(() => assertSchemaMatchesEntity(
            defineSchema({ name: 'member' }),
            dataSource.getMetadata(Member),
            { keyResolvers: { member: [keyTableResolver({ ...settings, keys: ['code'] })] } },
        ))).toEqual(['code']);
    });
});
