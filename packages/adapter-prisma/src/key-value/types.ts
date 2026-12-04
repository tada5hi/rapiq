/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyRelationSourceOptions } from '@rapiq/adapter-kit';
import type { ObjectLiteral } from '@rapiq/core';

/**
 * `(name, value)` rows held by a to-many relation of a model serving
 * keys of that model: either the flat names `keys` (`locale`) or every
 * key below the wildcard `prefix` (`attributes` for `'attributes.*'`).
 * `owner` is the model (`User`), whose records a query reaches at the
 * root and at every relation path of it (`IMetadata.getModel`);
 * `relation` its to-many relation holding the rows (`settings`).
 * `keyField`, `valueField` (default `name`, `value`) and the fields of
 * `condition` (also of the condition an `encode` returns) are fields of
 * the rows.
 */
export type KeyRelationResolverOptions<ROW extends ObjectLiteral = ObjectLiteral> = KeyRelationSourceOptions<ROW>;
