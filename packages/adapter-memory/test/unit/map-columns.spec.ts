/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Field,
    Fields,
    Filter,
    FilterFieldOperator,
} from '@rapiq/core';
import {
    compileFields,
    compileFilters,
} from '../../src';

const rows = [
    { id: 1, attributes: { department: 'sales', 'app.theme': 'dark' } },
    { id: 2, attributes: { department: 'ops', 'app.theme': 'light' } },
];

describe('map column entries', () => {
    it('should match a filter on a key of the map', () => {
        const matches = compileFilters(new Filter(FilterFieldOperator.EQUAL, 'attributes.department', 'sales'));

        expect(rows.filter((row) => matches(row)).map((row) => row.id)).toEqual([1]);
    });

    it('should project a key of the map', () => {
        const project = compileFields(new Fields([new Field('attributes.department')]));

        expect(project(rows[0]!)).toEqual({ attributes: { department: 'sales' } });
    });

    it('should document how a dotted key resolves', () => {
        const matches = compileFilters(new Filter(FilterFieldOperator.EQUAL, 'attributes.app.theme', 'dark'));

        // memory splits on dots: a literal key 'app.theme' is not addressed.
        expect(rows.filter((row) => matches(row)).map((row) => row.id)).toEqual([]);
    });
});
