/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { FiltersVisitorOptions } from '../filters';

export type FieldsVisitorOptions = {
    /**
     * Included relation paths: an included relation without direct
     * field picks keeps its whole subtree alongside the selected
     * fields; direct picks narrow it to the fieldset (#847).
     */
    relations?: string[],

    /**
     * Whether a relation path is a key-value relation: a pick below it
     * names one key, dots included.
     *
     * @experimental set by the compiled query from its key-value
     * sources; may change in a minor release.
     */
    keyValueRelation?: (name: string) => boolean,

    /**
     * Options for compiling the visibility gate conditions carried
     * by the fields (`Field.condition`). The same knobs the query's
     * filters are compiled with.
     */
    filters?: FiltersVisitorOptions
};
