/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { PathKey } from '@rapiq/adapter-kit';
import type { FiltersVisitorOptions } from '../filters';

export type FieldsVisitorOptions = {
    /**
     * Included relation paths: an included relation without direct
     * field picks keeps its whole subtree alongside the selected
     * fields; direct picks narrow it to the fieldset (#847).
     */
    relations?: string[],

    /**
     * The relation path and the name relative to its records a key
     * resolver claims a field name as, undefined for a property path: a
     * claimed key is picked as the property of those records it is
     * mounted under.
     *
     * @experimental set by the compiled query from its key resolvers;
     * may change in a minor release.
     */
    claimed?: (name: string) => PathKey | undefined,

    /**
     * Options for compiling the field conditions carried by the
     * fields (`Field.condition`). The same knobs the query's
     * filters are compiled with.
     */
    filters?: FiltersVisitorOptions
};
