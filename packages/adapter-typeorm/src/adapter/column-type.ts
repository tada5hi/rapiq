/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { TemporalKind } from '@rapiq/adapter-sql';

/**
 * The column type spellings, grouped by what the column holds, as
 * typeorm keeps them on the column metadata (the declared spelling,
 * not the driver's normalized one).
 */

/**
 * Column types holding text. `citext` is absent: it holds text too,
 * but its own comparisons already ignore case (see the filters
 * adapter's folding).
 */
export const TEXT_COLUMN_TYPES : ReadonlySet<string> = new Set<string>([
    'varchar',
    'character varying',
    'varying character',
    'char varying',
    'nvarchar',
    'national varchar',
    'char',
    'nchar',
    'national char',
    'character',
    'native character',
    'text',
    'tinytext',
    'mediumtext',
    'longtext',
    'ntext',
    'string',
]);

/**
 * Column types holding integers a JavaScript number represents
 * exactly (the 64-bit types are {@link BIGINT_COLUMN_TYPES}).
 */
export const INTEGER_COLUMN_TYPES : ReadonlySet<string> = new Set<string>([
    'tinyint',
    'smallint',
    'mediumint',
    'int',
    'int2',
    'int4',
    'integer',
]);

/**
 * Column types holding 64-bit integers, which the drivers hydrate as
 * strings.
 */
export const BIGINT_COLUMN_TYPES : ReadonlySet<string> = new Set<string>([
    'int8',
    'int64',
    'bigint',
    'unsigned big int',
]);

/**
 * Column types holding exact decimals, which the drivers hydrate as
 * strings.
 */
export const DECIMAL_COLUMN_TYPES : ReadonlySet<string> = new Set<string>([
    'dec',
    'decimal',
    'smalldecimal',
    'fixed',
    'numeric',
    'number',
]);

/**
 * Column types holding floating point numbers.
 */
export const FLOAT_COLUMN_TYPES : ReadonlySet<string> = new Set<string>([
    'float',
    'float4',
    'float8',
    'float64',
    'double',
    'double precision',
    'real',
]);

/**
 * How a date operand has to be spelled for the column it addresses.
 * A column absent from every table is not temporal and binds as-is.
 */
export const DATE_COLUMN_FORMATS : Readonly<Record<string, TemporalKind>> = {
    // a calendar day, no clock
    'date': 'date',

    // wall clock without an offset: the stored value carries no zone,
    // so the operand must be spelled in the same zone it was written
    // in. Binding a `Date` instead is what the pg and mysql drivers
    // then serialize in the HOST's local zone, shifting the window by
    // the host's offset on any non-UTC machine.
    'datetime': 'datetime',
    'datetime2': 'datetime',
    'smalldatetime': 'datetime',
    'timestamp': 'datetime',
    'timestamp without time zone': 'datetime',

    // zone-aware: the instant itself round-trips
    'datetimeoffset': 'instant',
    'timestamptz': 'instant',
    'timestamp with time zone': 'instant',
    'timestamp with local time zone': 'instant',
};

/**
 * Column types holding a JSON document: a native json column, or the
 * JSON text typeorm writes for `simple-json`.
 */
export const JSON_COLUMN_TYPES : ReadonlySet<string> = new Set<string>(['json', 'jsonb', 'simple-json']);

/**
 * `uniqueidentifier` is the mssql spelling; typeorm keeps whichever
 * one the column was declared with.
 */
export const UUID_COLUMN_TYPES : ReadonlySet<string> = new Set<string>(['uuid', 'uniqueidentifier']);
