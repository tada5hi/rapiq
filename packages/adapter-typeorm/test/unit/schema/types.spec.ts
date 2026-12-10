/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file */

import { ErrorCode, SchemaError, defineSchema } from '@rapiq/core';
import type { DataSource, DataSourceOptions } from 'typeorm';
import {
    Column,
    Entity,
    ManyToOne,
    PrimaryGeneratedColumn,
} from 'typeorm';
import {
    assertSchemaMatchesEntity,
    defineSchemaRegistryWithDataSource,
    defineSchemaWithEntity,
} from '../../../src';
import {
    createMysqlDataSourceOptions,
    createPostgresDataSourceOptions,
    createUnconnectedDataSource,
} from '../../data/factory';
import { Realm } from '../../data/entity/realm';

@Entity()
class Sample {
    @PrimaryGeneratedColumn()
    id!: number;

    // string
    @Column()
    name!: string;

    @Column('varchar')
    varchar!: string;

    @Column('text')
    text!: string;

    @Column('char')
    char!: string;

    @Column('citext')
    citext!: string;

    // integer
    @Column('int')
    int!: number;

    @Column('integer')
    integer!: number;

    @Column('smallint')
    smallint!: number;

    @Column('int2')
    int2!: number;

    @Column('int4')
    int4!: number;

    // number
    @Column('float')
    float!: number;

    @Column('real')
    real!: number;

    @Column('float4')
    float4!: number;

    @Column('float8')
    float8!: number;

    // boolean
    @Column()
    active!: boolean;

    @Column('boolean')
    boolean!: boolean;

    @Column('bool')
    bool!: boolean;

    // date
    @Column()
    seen!: Date;

    @Column('date')
    date!: string;

    @Column('timestamp')
    timestamp!: Date;

    @Column('timestamptz')
    timestamptz!: Date;

    @Column('timestamp with time zone')
    timestampWithTimeZone!: Date;

    @Column('timestamp without time zone')
    timestampWithoutTimeZone!: Date;

    // uuid
    @Column('uuid')
    uuid!: string;

    // json
    @Column('json')
    json!: Record<string, any>;

    @Column('jsonb')
    jsonb!: Record<string, any>;

    @Column('simple-json')
    simpleJson!: Record<string, any>;

    // JSON arrays (`filters.arrays`), in a json and in a text column
    @Column('json')
    items!: string[];

    @Column('text')
    lines!: string[];

    // enum
    @Column('enum', { enum: ['draft', 'published'] })
    status!: string;

    @Column('simple-enum', { enum: [1, 2] })
    level!: number;

    // 64-bit integers
    @Column('bigint')
    bigint!: string;

    @Column('int8')
    int8!: string;

    // omitted
    @Column('decimal')
    decimal!: string;

    @Column('numeric')
    numeric!: string;

    @Column('time')
    time!: string;

    @Column('int', { array: true })
    scores!: number[];

    @Column('varchar', { array: true })
    labels!: string[];

    @Column('simple-array')
    tags!: string[];

    @Column({ select: false })
    secret!: string;

    // a virtual join column, no column of the schema
    @ManyToOne(() => Realm)
    realm!: Realm;
}

/**
 * The spellings postgres does not declare.
 */
@Entity()
class MysqlSample {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column('nvarchar')
    nvarchar!: string;

    @Column('tinyint')
    tinyint!: number;

    @Column('mediumint')
    mediumint!: number;

    @Column('double')
    double!: number;

    @Column('datetime')
    datetime!: Date;

    @Column()
    active!: boolean;
}

const DERIVED = {
    id: 'integer',

    name: 'string',
    varchar: 'string',
    text: 'string',
    char: 'string',
    citext: 'string',

    int: 'integer',
    integer: 'integer',
    smallint: 'integer',
    int2: 'integer',
    int4: 'integer',

    bigint: 'bigint',
    int8: 'bigint',

    float: 'number',
    real: 'number',
    float4: 'number',
    float8: 'number',

    active: 'boolean',
    boolean: 'boolean',
    bool: 'boolean',

    seen: 'date',
    date: 'date',
    timestamp: 'date',
    timestamptz: 'date',
    timestampWithTimeZone: 'date',
    timestampWithoutTimeZone: 'date',

    uuid: 'uuid',

    json: 'json',
    jsonb: 'json',
    simpleJson: 'json',
    items: 'json',
    lines: 'string',

    status: { enum: ['draft', 'published'] },
    level: { enum: [1, 2] },
};

describe('src/schema (types)', () => {
    let dataSource : DataSource;
    let mysqlDataSource : DataSource;

    beforeAll(async () => {
        dataSource = await createUnconnectedDataSource({
            ...createPostgresDataSourceOptions(),
            entities: [Sample, Realm],
        } as DataSourceOptions);
        mysqlDataSource = await createUnconnectedDataSource({
            ...createMysqlDataSourceOptions(),
            entities: [MysqlSample],
        } as DataSourceOptions);
    });

    it('should derive the field types of the entity columns', () => {
        const schema = defineSchemaWithEntity(Sample, dataSource, { types: 'inherit' });

        expect(schema.types).toEqual(DERIVED);
    });

    it('should derive the field types of the mysql spellings', () => {
        const schema = defineSchemaWithEntity(MysqlSample, mysqlDataSource, { types: 'inherit' });

        expect(schema.types).toEqual({
            id: 'integer',
            nvarchar: 'string',
            tinyint: 'integer',
            mediumint: 'integer',
            double: 'number',
            datetime: 'date',
            active: 'boolean',
        });
    });

    it('should keep only json types for the filters arrays entries', () => {
        const schema = defineSchemaWithEntity<Sample>(Sample, dataSource, {
            types: 'inherit',
            filters: { arrays: ['items', 'lines'] },
        });

        expect(schema.types!.items).toEqual('json');
        expect(schema.types!.lines).toBeUndefined();
        expect(schema.types!.text).toEqual('string');
    });

    it('should derive the field types through the registry options', () => {
        const registry = defineSchemaRegistryWithDataSource(dataSource, { schemas: { sample: { types: 'inherit' } } });

        expect(registry.get('sample')!.types).toEqual(DERIVED);
        expect(registry.get('realm')!.types).toBeUndefined();
    });

    it('should leave the types undeclared without the option', () => {
        const schema = defineSchemaWithEntity(Sample, dataSource);

        expect(schema.types).toBeUndefined();
    });

    it('should use an explicit map as given', () => {
        const schema = defineSchemaWithEntity<Sample>(Sample, dataSource, { types: { name: 'uuid' } });

        expect(schema.types).toEqual({ name: 'uuid' });
    });

    it('should refuse a declared type contradicting the column', () => {
        const schema = defineSchema<Sample>({
            name: 'sample',
            types: { int: 'string' },
        });

        expect(() => assertSchemaMatchesEntity(schema, Sample, dataSource))
            .toThrow(SchemaError);
        expect(() => assertSchemaMatchesEntity(schema, Sample, dataSource))
            .toThrowError(expect.objectContaining({
                code: ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH,
                mismatches: [{
                    key: 'int',
                    type: 'string',
                    column: 'integer',
                }],
            }));
    });

    it('should refuse a declared type widening a bigint column', () => {
        const schema = defineSchema<Sample>({
            name: 'sample',
            types: { bigint: 'string', int8: 'number' },
        });

        expect(() => assertSchemaMatchesEntity(schema, Sample, dataSource))
            .toThrowError(expect.objectContaining({
                code: ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH,
                mismatches: [
                    {
                        key: 'bigint', 
                        type: 'string', 
                        column: 'bigint', 
                    },
                    {
                        key: 'int8', 
                        type: 'number', 
                        column: 'bigint', 
                    },
                ],
            }));
    });

    it('should accept integer declared on a bigint column', () => {
        const schema = defineSchema<Sample>({
            name: 'sample',
            types: { bigint: 'integer', int8: { enum: [1, 2] } },
        });

        expect(() => assertSchemaMatchesEntity(schema, Sample, dataSource)).not.toThrow();
    });

    it('should refuse date declared on a string column', () => {
        const schema = defineSchema<Sample>({
            name: 'sample',
            types: { varchar: 'date' },
        });

        expect(() => assertSchemaMatchesEntity(schema, Sample, dataSource)).toThrowError(expect.objectContaining({
            code: ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH,
            mismatches: [{
                key: 'varchar',
                type: 'date',
                column: 'string',
            }],
        }));
    });

    it('should report every contradicting declared type at once', () => {
        const schema = defineSchema<Sample>({
            name: 'sample',
            types: { int: 'string', name: 'boolean' },
        });

        expect(() => assertSchemaMatchesEntity(schema, Sample, dataSource)).toThrowError(expect.objectContaining({
            code: ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH,
            mismatches: [
                expect.objectContaining({ key: 'int' }),
                expect.objectContaining({ key: 'name' }),
            ],
        }));
    });

    it('should accept json declared for a filters arrays entry on a text column', () => {
        const schema = defineSchema<Sample>({
            name: 'sample',
            types: { lines: 'json' },
            filters: { arrays: ['lines'] },
        });

        expect(() => assertSchemaMatchesEntity(schema, Sample, dataSource)).not.toThrow();

        const unlisted = defineSchema<Sample>({
            name: 'sample',
            types: { lines: 'json' },
        });

        expect(() => assertSchemaMatchesEntity(unlisted, Sample, dataSource)).toThrow(SchemaError);
    });

    it('should refuse an enum member the column enum lacks', () => {
        const schema = defineSchema<Sample>({
            name: 'sample',
            types: { status: { enum: ['draft', 'archived'] } },
        });

        expect(() => assertSchemaMatchesEntity(schema, Sample, dataSource))
            .toThrow(SchemaError);
    });

    it('should accept a declared type matching or narrowing the column', () => {
        const schema = defineSchema<Sample>({
            name: 'sample',
            types: {
                int: 'integer',
                float: 'integer',
                varchar: 'uuid',
                status: { enum: ['draft'] },
            },
        });

        expect(() => assertSchemaMatchesEntity(schema, Sample, dataSource)).not.toThrow();
    });

    it('should accept any declaration on a column without a derived type', () => {
        const schema = defineSchema<Sample>({
            name: 'sample',
            types: {
                decimal: 'number',
                scores: 'json',
                labels: 'json',
                tags: 'string',
            },
        });

        expect(() => assertSchemaMatchesEntity(schema, Sample, dataSource)).not.toThrow();
    });

    it('should accept the derived types', () => {
        const schema = defineSchemaWithEntity(Sample, dataSource, { types: 'inherit' });

        expect(() => assertSchemaMatchesEntity(schema, Sample, dataSource)).not.toThrow();
    });
});
