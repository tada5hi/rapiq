/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Parameter,
    ResolutionScope,
    SchemaRegistry,
    defineSchema,
} from '../../../src';
import type { PendingKeyValidation } from '../../../src';
import { registry } from '../../data/schema';

function keyed(sink: PendingKeyValidation[]) : Array<{ key: string, path: string }> {
    return sink.map((entry) => ({ key: entry.key, path: entry.path }));
}

describe('src/schema/resolver obligation recording', () => {
    it('records the relations a dotted key traverses into the sink', () => {
        const sink : PendingKeyValidation[] = [];
        const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user', { obligationSink: sink });

        const resolved = scope.resolveKey('items.id');

        expect(resolved.success).toBe(true);
        expect(keyed(sink)).toEqual([{ key: 'items', path: 'items' }]);
        expect(sink[0]?.schema.hasValidator).toBeTypeOf('function');
    });

    it('records the include relation itself for the relations parameter', () => {
        const sink : PendingKeyValidation[] = [];
        const scope = ResolutionScope.for(registry, Parameter.RELATIONS, 'user', { obligationSink: sink });

        scope.resolveKey('items');

        expect(keyed(sink)).toEqual([{ key: 'items', path: 'items' }]);
    });

    it('records each segment of a deep include path', () => {
        const sink : PendingKeyValidation[] = [];
        const scope = ResolutionScope.for(registry, Parameter.RELATIONS, 'user', { obligationSink: sink });

        scope.resolveKey('items.realm');

        expect(keyed(sink)).toEqual([
            { key: 'items', path: 'items' },
            { key: 'realm', path: 'items.realm' },
        ]);
    });

    it('records a relation targeted directly by a filter (array operator target)', () => {
        const scoped = new SchemaRegistry();

        scoped.add(defineSchema({
            name: 'user',
            filters: { allowed: ['id', 'items'] },
            relations: { allowed: ['items'] },
            schemaMapping: { items: 'item' },
        }));
        scoped.add(defineSchema({ name: 'item', filters: { allowed: ['id'] } }));

        const sink : PendingKeyValidation[] = [];
        const scope = ResolutionScope.for(scoped, Parameter.FILTERS, 'user', { obligationSink: sink });

        scope.resolveKey('items');

        expect(keyed(sink)).toEqual([{ key: 'items', path: 'items' }]);
    });

    it('records nothing for a scalar leaf', () => {
        const sink : PendingKeyValidation[] = [];
        const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user', { obligationSink: sink });

        scope.resolveKey('name');

        expect(sink).toEqual([]);
    });

    it('is a no-op when no sink is supplied', () => {
        const scope = ResolutionScope.for(registry, Parameter.FILTERS, 'user');

        expect(() => scope.resolveKey('items.id')).not.toThrow();
    });

    // `event` declares no `scope` relation, though a schema of that name is
    // registered: its `scope` is a column unless an array operator targets it (#1091).
    describe('a leaf named like a registered schema the parent does not declare', () => {
        function buildScoped(sink: PendingKeyValidation[]) {
            const scoped = new SchemaRegistry();

            scoped.add(defineSchema({ name: 'scope', filters: { allowed: ['id'] } }));
            scoped.add(defineSchema({ name: 'event', filters: { allowed: ['id', 'scope'] } }));

            return ResolutionScope.for(scoped, Parameter.FILTERS, 'event', { obligationSink: sink });
        }

        it('records nothing for a comparison on it', () => {
            const sink : PendingKeyValidation[] = [];

            expect(buildScoped(sink).resolveKey('scope').success).toBeTruthy();
            expect(sink).toEqual([]);
        });

        it('refuses it as an undeclared relation when an array operator targets it, recording nothing', () => {
            const sink : PendingKeyValidation[] = [];

            const resolved = buildScoped(sink).resolveKey('scope', 'scope', { relationTarget: true });

            expect(resolved.success).toBeFalsy();
            expect(sink).toEqual([]);
        });
    });
});
