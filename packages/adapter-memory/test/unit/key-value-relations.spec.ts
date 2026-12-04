/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    ErrorCode,
    Field,
    FieldOperator,
    Fields,
    Filter,
    FilterFieldOperator,
    Query,
    Relation,
    Relations,
} from '@rapiq/core';
import type { KeyValueGate } from '@rapiq/core';
import {
    applyQuery,
    compileFields,
    compileFilters,
    compileQuery,
} from '../../src';

const rows = [
    { id: 1, attributes: { department: 'sales', 'app.theme': 'dark' } },
    { id: 2, attributes: { department: 'ops', 'app.theme': 'light' } },
];

describe('key-value relation entries', () => {
    it('should match a filter on a key of the map', () => {
        const matches = compileFilters(new Filter(FilterFieldOperator.EQUAL, 'attributes.department', 'sales'));

        expect(rows.filter((row) => matches(row)).map((row) => row.id)).toEqual([1]);
    });

    it('should project a key of the map', () => {
        const project = compileFields(new Fields([new Field('attributes.department')]));

        expect(project(rows[0])).toEqual({ attributes: { department: 'sales' } });
    });

    it('should document how a dotted key resolves', () => {
        const matches = compileFilters(new Filter(FilterFieldOperator.EQUAL, 'attributes.app.theme', 'dark'));

        // memory splits on dots: a literal key 'app.theme' is not addressed.
        expect(rows.filter((row) => matches(row)).map((row) => row.id)).toEqual([]);
    });

    it('should drop an excluded key from the whole map of an ungated relation', () => {
        const { data } = applyQuery(new Query({
            relations: new Relations([new Relation('attributes')]),
            fields: new Fields([new Field('attributes.department', FieldOperator.EXCLUDE)]),
        }), rows);

        expect(data).toEqual([
            { id: 1, attributes: { 'app.theme': 'dark' } },
            { id: 2, attributes: { 'app.theme': 'light' } },
        ]);
    });

    it('should drop an excluded key next to a root pick', () => {
        const { data } = applyQuery(new Query({
            relations: new Relations([new Relation('attributes')]),
            fields: new Fields([new Field('id'), new Field('attributes.department', FieldOperator.EXCLUDE)]),
        }), rows);

        expect(data[0]).toEqual({ id: 1, attributes: { 'app.theme': 'dark' } });
    });

    describe('deferred key gate', () => {
        const query = (keyValueGate: KeyValueGate, fields: Field[] = []) => new Query({
            relations: new Relations([new Relation('attributes', keyValueGate)]),
            fields: new Fields(fields),
        });

        it('should apply a sync gate to the keys of the map', () => {
            const keyValueGate = vi.fn((keys: string[]) => keys.filter((key) => key !== 'attributes.department'));

            const { data } = applyQuery(query(keyValueGate), rows);

            expect(data).toEqual([
                { id: 1, attributes: { 'app.theme': 'dark' } },
                { id: 2, attributes: { 'app.theme': 'light' } },
            ]);
            // one call per applyQuery, over the keys of every record.
            expect(keyValueGate).toHaveBeenCalledTimes(1);
            expect(keyValueGate).toHaveBeenCalledWith(['attributes.department', 'attributes.app.theme']);
            // the input is never mutated.
            expect(rows[0]!.attributes).toEqual({ department: 'sales', 'app.theme': 'dark' });
        });

        it('should batch the keys of every returned record into one call', () => {
            const keyValueGate = vi.fn((keys: string[]) => keys.filter((key) => key !== 'attributes.b'));
            const data = [
                { id: 1, attributes: { a: 1, b: 2 } },
                { id: 2, attributes: { c: 3 } },
                { id: 3 },
            ];

            const output = applyQuery(query(keyValueGate), data);

            expect(keyValueGate).toHaveBeenCalledTimes(1);
            expect(keyValueGate).toHaveBeenCalledWith(['attributes.a', 'attributes.b', 'attributes.c']);
            expect(output.data).toEqual([
                { id: 1, attributes: { a: 1 } },
                { id: 2, attributes: { c: 3 } },
                { id: 3 },
            ]);
        });

        it('should still gate a single record through the compiled projector', () => {
            const compiled = compileQuery(query((keys) => keys.filter((key) => key !== 'attributes.department')));

            expect(compiled.projector!(rows[0]!)).toEqual({ id: 1, attributes: { 'app.theme': 'dark' } });
        });

        it('should apply the gate next to an exclusion-only fieldset', () => {
            const { data } = applyQuery(
                query((keys) => keys.filter((key) => key !== 'attributes.department'), [
                    new Field('attributes.app.theme', FieldOperator.EXCLUDE),
                ]),
                rows,
            );

            expect(data[0]!.attributes).not.toHaveProperty('department');
        });

        it('should drop an excluded key from the whole map, before asking the gate', () => {
            const keyValueGate = vi.fn((keys: string[]) => keys);

            const { data } = applyQuery(
                query(keyValueGate, [new Field('attributes.department', FieldOperator.EXCLUDE)]),
                rows,
            );

            expect(data).toEqual([
                { id: 1, attributes: { 'app.theme': 'dark' } },
                { id: 2, attributes: { 'app.theme': 'light' } },
            ]);
            expect(keyValueGate).toHaveBeenCalledWith(['attributes.app.theme']);
        });

        it('should not call the gate for named keys', () => {
            const keyValueGate = vi.fn((keys: string[]) => keys);

            const { data } = applyQuery(query(keyValueGate, [new Field('id'), new Field('attributes.department')]), rows);

            expect(keyValueGate).not.toHaveBeenCalled();
            expect(data[0]).toEqual({ id: 1, attributes: { department: 'sales' } });
        });

        it('should refuse an async gate', () => {
            let error : unknown;

            try {
                applyQuery(query(async (keys) => keys), rows);
            } catch (e) {
                error = e;
            }

            expect(error).toBeInstanceOf(AdapterError);
            expect((error as AdapterError).code).toEqual(ErrorCode.FEATURE_UNSUPPORTED);
            expect((error as { feature?: string }).feature).toEqual('relations:key-value-async-gate');
        });
    });
});
