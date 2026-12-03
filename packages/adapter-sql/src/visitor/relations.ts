import type { RelationsInterpreterOptions } from './types';
/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    IRelationVisitor,
    IRelationsVisitor,
    Relation,
    Relations,
} from '@rapiq/core';
import type { IRelationsAdapter } from '../adapter';


export class RelationsVisitor implements IRelationsVisitor<IRelationsAdapter>,
IRelationVisitor<IRelationsAdapter> {
    protected adapter: IRelationsAdapter;

    protected options: RelationsInterpreterOptions = {};

    constructor(
        adapter: IRelationsAdapter,
        options: RelationsInterpreterOptions = {},
    ) {
        this.adapter = adapter;
        this.options = options;
    }

    visitRelation(expr: Relation): IRelationsAdapter {
        this.adapter.add(expr.name, { include: true, validateKeys: expr.validateKeys });

        return this.adapter;
    }

    visitRelations(expr: Relations): IRelationsAdapter {
        for (const item of expr.value) {
            item.accept(this);
        }

        return this.adapter;
    }
}
