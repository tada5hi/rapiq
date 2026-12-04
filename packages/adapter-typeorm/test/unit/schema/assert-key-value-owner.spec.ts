/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { defineSchema, flatKeyValueMount } from '@rapiq/core';
import type { ObjectLiteral } from '@rapiq/core';
import type { DataSource } from 'typeorm';
import type { TypeormKeyValueSource } from '../../../src';
import { SchemaEntityMismatchError, assertSchemaMatchesEntity } from '../../../src';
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

const settings : TypeormKeyValueSource = {
    target: MemberSetting,
    foreignKey: 'memberId',
    mount: flatKeyValueMount(['locale', 'theme']),
    ...codec,
};

const flags : TypeormKeyValueSource = {
    target: MemberFlag,
    parent: Member,
    parentKey: 'code',
    foreignKey: 'memberCode',
    mount: flatKeyValueMount(['badge']),
    ...codec,
};

const notes : TypeormKeyValueSource = {
    target: TicketNote,
    foreignKey: 'ticketId',
    mount: flatKeyValueMount(['priority']),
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
        expect(resolveKeyValueOwner(dataSource, notes)).toBeUndefined();
    });

    it('should prefer an explicit parent over the inferred owner', () => {
        expect(resolveKeyValueOwner(dataSource, { ...settings, parent: Ticket }))
            .toBe(dataSource.getMetadata(Ticket));
    });

    it('should ignore the tables of another owner', () => {
        expect(() => assertSchemaMatchesEntity(
            defineSchema({ name: 'ticket', fields: { allowed: ['id', 'title', 'priority'] } }),
            dataSource.getMetadata(Ticket),
            { keyValueSources: tables },
        )).not.toThrow();
    });

    it('should check the tables of the entity it owns', () => {
        expect(() => assertSchemaMatchesEntity(
            defineSchema({ name: 'member', fields: { allowed: ['id', 'name', 'code', 'locale', 'theme', 'badge'] } }),
            dataSource.getMetadata(Member),
            { keyValueSources: tables },
        )).not.toThrow();

        expect(grabKeys(() => assertSchemaMatchesEntity(
            defineSchema({
                name: 'member',
                fields: { allowed: ['id', 'name', 'code', 'locale', 'theme'] },
                filters: { allowed: ['id'] },
            }),
            dataSource.getMetadata(Member),
            // the notes resolve no owner, so they would count here too.
            { keyValueSources: [settings, flags] },
        ))).toEqual(['badge']);

        expect(grabKeys(() => assertSchemaMatchesEntity(
            defineSchema({ name: 'member' }),
            dataSource.getMetadata(Member),
            { keyValueSources: [{ ...settings, mount: flatKeyValueMount(['code']) }] },
        ))).toEqual(['code']);
    });
});
