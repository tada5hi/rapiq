/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { toCanonicalUuid } from '@rapiq/core';
import type { ScopedTagValue } from './types';


export function isScopedTagValue(value: unknown) : value is ScopedTagValue {
    if (value instanceof Date) {
        return !Number.isNaN(value.getTime());
    }

    return value === null ||
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'bigint' ||
        typeof value === 'boolean';
}

/**
 * The tag every result selected from a schema's rows depends on: `role`.
 *
 * `schema` is the rapiq schema NAME (`Schema.name`), on both the reading
 * and the writing side.
 */
export function buildCollectionTag(schema: string) : string {
    return schema;
}

/**
 * The tag one row carries: `role:<id>`.
 */
export function buildRecordTag(schema: string, id: string | number) : string {
    return `${schema}:${id}`;
}

/**
 * The tag a result selected by one column value depends on:
 * `userRole:userId=<value>`. `null` is spelled `null`.
 *
 * The spelling is canonical, so the types a database treats as equal meet:
 * a boolean is spelled `1` or `0` (as the number a filter may carry for it),
 * a Date as its epoch milliseconds, and a `BigInt` as its digits (the
 * string a driver hydrates a 64-bit integer column as). Within one column `true` and `1`
 * therefore share a tag, which can only over-invalidate.
 */
export function buildScopedTag(schema: string, column: string, value: ScopedTagValue) : string {
    return `${schema}:${column}=${spellScopedTagValue(value)}`;
}

/**
 * A `ScopedTagValueNormalizer` for uuid columns: a string spelling a uuid
 * (any spelling postgres accepts: either case, braced, hyphen-less) is
 * answered in the canonical form postgres outputs and TypeORM generates,
 * hyphenated and lower-case. Everything else passes through untouched.
 *
 * Hand the same function to the reader and the writer. Folding several
 * spellings into one tag can only over-invalidate: two values a column
 * keeps apart (a case-sensitive text column holding both `ABC...` and
 * `abc...`) then share a tag, which bumps more readers, never fewer.
 */
export function normalizeScopedUuid(_schema: string, _column: string, value: ScopedTagValue) : ScopedTagValue {
    if (typeof value !== 'string') {
        return value;
    }

    return toCanonicalUuid(value) ?? value;
}

function spellScopedTagValue(value: ScopedTagValue) : string {
    if (typeof value === 'boolean') {
        return value ? '1' : '0';
    }

    if (value instanceof Date) {
        return String(value.getTime());
    }

    return String(value);
}
