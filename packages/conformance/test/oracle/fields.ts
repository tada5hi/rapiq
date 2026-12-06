/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import type { Query } from '@rapiq/core';
import { FieldOperator } from '@rapiq/core';
import type { GraphModel, SchemaModel } from '../model/types';
import { rootOf, schemaAt } from '../model/types';
import type { FieldsRequest } from '../requests/fields';
import type { Verdict } from './core';
import { checkKey } from './core';

/**
 * The fields allow-list: `allowed` and `default` together, either one
 * alone when only it is declared (schemas.md, Strict mode).
 */
function fieldsAllowList(schema: SchemaModel) : string[] | undefined {
    if (typeof schema.allowed.fields === 'undefined' && typeof schema.fieldsDefault === 'undefined') {
        return undefined;
    }

    return [...(schema.allowed.fields ?? []), ...(schema.fieldsDefault ?? [])];
}

/**
 * Is the canonical field `path` permitted? `defaulted` marks a name of the
 * implicit projection below a root default include: the include bypassed
 * the relations hook (relations.md, Default includes), so its first hop
 * does too; the fields hook and the allow-lists still apply.
 */
export function checkFieldKey(model: GraphModel, path: string, defaulted = false) : Verdict {
    return checkKey(model, 'fields', path, fieldsAllowList, !defaulted);
}

/** The relation path of a field: its segments before the leaf, or before a wildcard prefix (schemas.md, Wildcard entries). */
function levelOf(model: GraphModel, path: string) : string[] {
    const segments = path.split('.');
    const index = segments.findIndex((segment, position) => {
        const schema = schemaAt(model, segments.slice(0, position));

        return position === segments.length - 1 || (!!schema && !!fieldsAllowList(schema)?.includes(`${segment}.*`));
    });

    return segments.slice(0, index);
}

/**
 * A level below an all-denied schema (`allowed: []` and `default: []`)
 * is emitted empty and hydrates whole: the known gap #1030 tracks for v3.
 */
function belowAllDenied(model: GraphModel, level: string[]) : boolean {
    return Array.from({ length: level.length + 1 }, (_, index) => schemaAt(model, level.slice(0, index)))
        .some((schema) => schema?.allowed.fields?.length === 0 && schema.fieldsDefault?.length === 0);
}

/**
 * Every refused name of a parsed projection, and every emitted level
 * (the root, an included relation) left empty although
 * it has something to fall back to: an empty level reads as "every
 * column" (fields.md). `unhooked` is the same request parsed without
 * the fields hooks: a level it projects that the hooks emptied must
 * not be emitted empty either.
 */
export function refusedFields(model: GraphModel, request: FieldsRequest, query: Query, unhooked?: Query) : string[] {
    const root = rootOf(model);
    const failures : string[] = [];
    const includes = query.relations.value.map((relation) => relation.name);
    const defaults = (request.relations ?? []).length === 0 ? (root.relationsDefault ?? []) : [];
    // without includes (and no default standing in) a relation field auto-joins.
    const gated = typeof request.relations !== 'undefined' || defaults.length > 0;

    for (const field of query.fields.value) {
        if (field.operator === FieldOperator.EXCLUDE) {
            continue;
        }

        const level = levelOf(model, field.name).join('.');
        const head = field.name.split('.')[0] as string;

        if (gated && level !== '' && !includes.includes(level)) {
            failures.push(`field '${field.name}': relation '${level}' is not included`);
        }

        const defaulted = level !== '' && defaults.includes(head) && !request.named.includes(field.name);
        const verdict = checkFieldKey(model, field.name, defaulted);

        if (!verdict.permitted) {
            failures.push(`field '${field.name}': ${verdict.reason}`);
        }
    }

    const emitted = new Set(query.fields.value.map((field) => levelOf(model, field.name).join('.')));
    const projected = new Set((unhooked?.fields.value ?? []).map((field) => levelOf(model, field.name).join('.')));
    const levels = ['', ...includes];

    for (const level of levels) {
        const path = level === '' ? [] : level.split('.');

        if (emitted.has(level) || belowAllDenied(model, path)) {
            continue;
        }

        const schema = schemaAt(model, path);
        // a wildcard names no key, so it never expands into the projection (fields.md, Wildcards).
        const fallback = (schema?.fieldsDefault?.length ?? 0) > 0 ?
            schema?.fieldsDefault :
            schema?.allowed.fields?.filter((name) => !name.endsWith('.*'));

        if ((fallback?.length ?? 0) > 0 || projected.has(level)) {
            failures.push(`level '${level || '<root>'}' is emitted empty`);
        }
    }

    return failures;
}
