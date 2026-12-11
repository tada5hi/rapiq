/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { ErrorCode } from '@rapiq/core';
import { EntitySchema } from 'typeorm';
import type { DataSource } from 'typeorm';
import { TypeormAdapter } from '../../../src';
import { createUnconnectedDataSource } from '../../data/factory';

type Document = {
    id: number,
    data: string,
};

const DocumentEntity = new EntitySchema<Document>({
    name: 'json_bind_document',
    columns: {
        id: {
            type: 'int',
            primary: true,
            generated: true,
        },
        data: { type: 'json', nullable: true },
    },
});

describe('src/adapter/filters.ts (json bind, mysql family)', () => {
    let mysql : DataSource;
    let mariadb : DataSource;

    beforeAll(async () => {
        mysql = await createUnconnectedDataSource({
            type: 'mysql',
            database: 'test',
            entities: [DocumentEntity],
        });
        mariadb = await createUnconnectedDataSource({
            type: 'mariadb',
            database: 'test',
            entities: [DocumentEntity],
        });
    });

    const bind = (dataSource: DataSource, value: unknown) => {
        const queryBuilder = dataSource.getRepository(DocumentEntity).createQueryBuilder('document');

        return new TypeormAdapter({ queryBuilder }).filters.bindValue('data', value);
    };

    it('should bind a scalar as given on mysql, whose json compares it as JSON', () => {
        expect(bind(mysql, 'hello')).toEqual('hello');
        expect(bind(mysql, 7)).toEqual(7);
    });

    it('should bind the JSON text on mariadb, whose json is text', () => {
        expect(bind(mariadb, 'hello')).toEqual('"hello"');
        expect(bind(mariadb, 7)).toEqual('7');
        expect(bind(mariadb, 9007199254740993n)).toEqual('9007199254740993');
    });

    it('should refuse a non-finite number on both', () => {
        for (const dataSource of [mysql, mariadb]) {
            for (const value of [NaN, Infinity, -Infinity]) {
                expect(() => bind(dataSource, value))
                    .toThrowError(expect.objectContaining({ code: ErrorCode.KEY_VALUE_INVALID }));
            }
        }
    });
});
