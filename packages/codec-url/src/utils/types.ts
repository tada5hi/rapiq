/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { FieldType } from '@rapiq/core';

/**
 * The type the schema of a schema-aware encode pass declares for a
 * filter key, `undefined` for an untyped one. The decoder reads the
 * value of a typed field as text and casts it to the type. `targets`
 * are the fields of the enclosing `elemMatch` operators, outermost
 * first, each relative to the interior before it: `field` is looked up
 * in the innermost interior, as the decoder resolves it.
 */
export type FieldTypeLookup = (field: string, targets?: readonly string[]) => FieldType | undefined;
