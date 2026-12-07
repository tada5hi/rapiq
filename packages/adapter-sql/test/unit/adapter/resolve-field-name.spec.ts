/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file */
import {
    FieldsAdapter,
    FiltersAdapter,
    RelationsAdapter,
    SortsAdapter,
    pg,
} from '../../../src';

const toSnakeCase = (name: string) => name.replace(/[A-Z]/g, (char) => `_${char.toLowerCase()}`);

class SnakeFieldsAdapter extends FieldsAdapter {
    override resolveFieldName(name: string) : string {
        return toSnakeCase(name);
    }
}

class SnakeFiltersAdapter extends FiltersAdapter {
    override resolveFieldName(name: string) : string {
        return toSnakeCase(name);
    }
}

class SnakeSortsAdapter extends SortsAdapter {
    override resolveFieldName(name: string) : string {
        return toSnakeCase(name);
    }
}

describe('src/adapter (resolveFieldName hook)', () => {
    it('should map a property name to its column in SELECT, WHERE and ORDER BY', () => {
        const relations = new RelationsAdapter();
        const options = { ...pg, rootAlias: 'user' };

        const fields = new SnakeFieldsAdapter(relations, options);
        const filters = new SnakeFiltersAdapter(relations, options);
        const sorts = new SnakeSortsAdapter(relations, options);

        fields.add('createdAt');
        fields.add('realm.displayName');
        filters.where('realm.displayName', '=', 'x');
        sorts.add('createdAt', 'DESC');

        expect(fields.getColumns()).toEqual([
            '"user"."created_at"',
            '"r5_realm"."display_name"',
        ]);
        expect(filters.getQuery()).toEqual('"r5_realm"."display_name" = $1');
        expect(sorts.getOrderBy()).toEqual(['"user"."created_at" DESC']);
    });
});
