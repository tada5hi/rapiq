/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file */

import type { ObjectLiteral } from '@rapiq/core';
import {
    AdapterError,
    ErrorCode,
    defineQuery,
    eq,
} from '@rapiq/core';
import type { DataSource } from 'typeorm';
import {
    Column,
    Entity,
    ManyToOne,
    PrimaryGeneratedColumn,
} from 'typeorm';
import { TypeormAdapter } from '../../../src';
import { createUnconnectedDataSource } from '../../data/factory';

@Entity({ name: 'map_team' })
class MapTeam {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({ type: 'simple-json', nullable: true })
    settings: Record<string, string> | null;
}

@Entity({ name: 'map_member' })
class MapMember {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({ type: 'simple-json', nullable: true })
    prefs: Record<string, string> | null;

    @ManyToOne(() => MapTeam, { nullable: true })
    team: MapTeam | null;
}

function catchError(fn: () => unknown) : AdapterError {
    try {
        fn();
    } catch (e) {
        return e as AdapterError;
    }

    throw new Error('Expected an error to be thrown.');
}

describe('src/adapter (keys below a map column)', () => {
    let dataSource : DataSource;

    beforeAll(async () => {
        dataSource = await createUnconnectedDataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: [MapMember, MapTeam],
        });
    });

    const execute = (input: Parameters<typeof defineQuery<ObjectLiteral>>[0]) => new TypeormAdapter({ queryBuilder: dataSource.getRepository(MapMember).createQueryBuilder('member') }).execute(defineQuery<ObjectLiteral>(input));

    it('should read a map column whole', () => {
        expect(() => execute({ fields: ['id', 'prefs'] })).not.toThrow();
    });

    it('should refuse a key below a map column as a client error, for every parameter', () => {
        const cases : [Parameters<typeof execute>[0], string, string[]][] = [
            [{ fields: ['id', 'prefs.theme'] }, 'fields:map-key', ['prefs', 'theme']],
            [{ filters: eq('prefs.theme', 'dark') }, 'filters:map-key', ['prefs', 'theme']],
            [{ sorts: { 'prefs.theme': 'ASC' } }, 'sorts:map-key', ['prefs', 'theme']],
            [{ fields: ['team.settings.color'] }, 'fields:map-key', ['team', 'settings', 'color']],
        ];

        for (const [input, feature, path] of cases) {
            const error = catchError(() => execute(input));

            expect(error).toBeInstanceOf(AdapterError);
            expect(error.code).toEqual(ErrorCode.FEATURE_UNSUPPORTED);
            expect(error.feature).toEqual(feature);
            // traced: the client named the key, so it is answered with a 400.
            expect(error.issues).toEqual([expect.objectContaining({ code: ErrorCode.FEATURE_UNSUPPORTED, path })]);
        }
    });

    it('should keep a relation path and its columns', () => {
        expect(() => execute({ fields: ['id', 'team.id'], filters: eq('team.id', 1) })).not.toThrow();
    });
});
