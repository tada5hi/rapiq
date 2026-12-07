/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/**
 * Method key of a sub-schema's allow-list verdict for a local name.
 * A symbol, so a consumer subclass declaring its own `checkName` cannot
 * replace the verdict by accident; a global one, so two copies of this
 * package judge each other's schemas. Not re-exported by any barrel.
 *
 * @internal
 */
export const NAME_VERDICT = Symbol.for('rapiq.schema.checkName');
