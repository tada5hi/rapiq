/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file */

import {
    ErrorCode,
    Filter,
    FilterFieldOperator,
    SchemaError,
    SchemaRegistry,
    defineSchema,
    normalizeFieldType,
} from '@rapiq/core';
import type { FieldType } from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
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

    @Column('int', { unsigned: true })
    uint!: number;

    // an unsigned 64-bit column: exact as a `bigint` up to 2^63 - 1
    @Column('bigint', { unsigned: true })
    ubig!: string;
}

function normalize(input: Record<string, FieldType>) {
    return Object.fromEntries(Object.entries(input).map(([key, type]) => [key, normalizeFieldType(type)]));
}

const DERIVED = normalize({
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
    date: { type: 'string', format: 'date' },
    timestamp: 'date',
    timestamptz: 'date',
    timestampWithTimeZone: 'date',
    timestampWithoutTimeZone: 'date',

    uuid: { type: 'string', format: 'uuid' },

    json: 'json',
    jsonb: 'json',
    simpleJson: 'json',
    items: 'json',
    lines: 'string',

    status: { type: 'string', enum: ['draft', 'published'] },
    level: { type: 'integer', enum: [1, 2] },
});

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

        expect(schema.types).toEqual(normalize({
            id: 'integer',
            nvarchar: 'string',
            tinyint: 'integer',
            mediumint: 'integer',
            double: 'number',
            datetime: 'date',
            active: 'boolean',
            uint: 'integer',
            ubig: 'bigint',
        }));
    });

    it('should keep a value past 2^53 of an unsigned 64-bit column exact and refuse one past 2^63 - 1', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchemaWithEntity(MysqlSample, mysqlDataSource, {
            name: 'mysqlSample',
            types: 'inherit',
            throwOnFailure: true,
            filters: { allowed: ['ubig'] },
        }));

        const parser = new SimpleParser(registry);

        expect(parser.parse({ filters: { ubig: '9007199254740993' } }, { schema: 'mysqlSample' }).filters.value)
            .toEqual([new Filter(FilterFieldOperator.EQUAL, 'ubig', 9007199254740993n)]);
        expect(() => parser.parse({ filters: { ubig: '18446744073709551615' } }, { schema: 'mysqlSample' }))
            .toThrowError(expect.objectContaining({
                code: ErrorCode.INPUT_REJECTED,
                issues: [expect.objectContaining({ code: ErrorCode.FILTER_VALUE_TYPE_INVALID })],
            }));
    });

    it('should keep only json types for the filters arrays entries', () => {
        const schema = defineSchemaWithEntity<Sample>(Sample, dataSource, {
            types: 'inherit',
            filters: { arrays: ['items', 'lines'] },
        });

        expect(schema.types!.items).toEqual({ type: 'json' });
        expect(schema.types!.lines).toBeUndefined();
        expect(schema.types!.text).toEqual({ type: 'string' });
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
        const schema = defineSchemaWithEntity<Sample>(Sample, dataSource, { types: { name: { type: 'string', format: 'uuid' } } });

        expect(schema.types).toEqual({ name: { type: 'string', format: 'uuid' } });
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
                    type: { type: 'string' },
                    column: { type: 'integer' },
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
                        type: { type: 'string' },
                        column: { type: 'bigint' },
                    },
                    {
                        key: 'int8',
                        type: { type: 'number' },
                        column: { type: 'bigint' },
                    },
                ],
            }));
    });

    it('should accept integer declared on a bigint column', () => {
        const schema = defineSchema<Sample>({
            name: 'sample',
            types: { bigint: 'integer', int8: { type: 'integer', enum: [1, 2] } },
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
                type: { type: 'date' },
                column: { type: 'string' },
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
            types: { status: { type: 'string', enum: ['draft', 'archived'] } },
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
                varchar: { type: 'string', format: 'uuid' },
                status: { type: 'string', enum: ['draft'] },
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

    it('should narrow a timestamp column by a date-time format and a date-only column by a date format', () => {
        const schema = defineSchema<Sample>({
            name: 'sample',
            types: {
                timestamp: { type: 'string', format: 'date-time' },
                timestamptz: { type: 'string', format: 'date' },
                date: { type: 'string', format: 'date' },
            },
        });

        expect(() => assertSchemaMatchesEntity(schema, Sample, dataSource)).not.toThrow();

        const widening = defineSchema<Sample>({
            name: 'sample',
            types: { date: 'date' },
        });

        expect(() => assertSchemaMatchesEntity(widening, Sample, dataSource)).toThrowError(expect.objectContaining({
            code: ErrorCode.SCHEMA_FIELD_TYPE_MISMATCH,
            mismatches: [{
                key: 'date',
                type: { type: 'date' },
                column: { type: 'string', format: 'date' },
            }],
        }));
    });

    it('should name both types of a mismatch in the message', () => {
        const schema = defineSchema<Sample>({
            name: 'sample',
            types: { date: 'date' },
        });

        expect(() => assertSchemaMatchesEntity(schema, Sample, dataSource))
            .toThrowError(/date: date does not narrow the column type \{ type: 'string', format: 'date' \}/);
    });

    it('should accept the derived types', () => {
        const schema = defineSchemaWithEntity(Sample, dataSource, { types: 'inherit' });

        expect(() => assertSchemaMatchesEntity(schema, Sample, dataSource)).not.toThrow();
    });
});
