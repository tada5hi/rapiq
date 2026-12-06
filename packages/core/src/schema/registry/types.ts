/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Schema } from '../module';

/**
 * The schema object of the records at a relation path (`''` for the
 * root), undefined for records without one.
 */
export type SchemaLookup = (path: string) => Schema<any> | undefined;
