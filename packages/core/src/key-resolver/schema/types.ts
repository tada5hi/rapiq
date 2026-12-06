/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Schema, SchemaRegistry } from '../../schema';

/**
 * The schema a query was parsed against: the schema object of its root
 * records, registered or not (its name, if it has one, names their
 * schema; its `schemaMapping` maps their relations), and the registry
 * the related schemas resolve through.
 */
export type QuerySchemaStamp = {
    schema: Schema<any>,
    registry: SchemaRegistry,
};

/**
 * The name of the schema of the records at a relation path (`''` for
 * the root), undefined for records without a named one.
 */
export type QuerySchemaNameLookup = (path: string) => string | undefined;

/**
 * The schema object of the records at a relation path (`''` for the
 * root), undefined for records without one.
 */
export type QuerySchemaLookup = (path: string) => Schema<any> | undefined;
