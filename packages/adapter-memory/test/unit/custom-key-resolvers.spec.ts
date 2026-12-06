/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition, ObjectLiteral } from '@rapiq/core';
import {
    Condition,
    SchemaRegistry,
    defineComputedKey,
    defineQuery,
    defineSchema,
    elemMatch,
    eq,
    gte,
    ne,
    or,
} from '@rapiq/core';
import { SimpleParser } from '@rapiq/parser-simple';
import type { MemoryKeyResolver } from '../../src';
import { applyQuery, applyQueryAsync } from '../../src';
import { createMatrixResolver } from '../data/key-resolver-matrix';
import {
    buildKeyConditionQuery,
    createKeyConditionResolvers,
    expectKeyConditionRefusal,
    keyConditionCases,
} from '../data/key-conditions';
import { buildKeyResolverParityRecords, createKeyResolverParitySchema } from '../data/key-resolver-parity';
import {
    buildCustomKeyResolverQuery,
    buildCustomKeyResolverRecords,
    computeContactValues,
    contactKey,
    contactOf,
    createCustomKeyResolverSchema,
    createCustomKeyResolvers,
    createDeclaredKeyResolvers,
    createWeatherService,
    customKeyResolverCases,
    customKeyResolverConditionCases,
    customKeyResolverData,
    customKeyResolverPage,
    expectCustomKeyRefusal,
    handleOf,
    pageCustomKeyCalls,
    pageCustomKeyRecords,
    projectCustomKeyRecords,
    temperatureOf,
} from '../data/custom-key-resolvers';

describe('custom key resolvers (memory)', () => {
    const cases = [...customKeyResolverCases, ...customKeyResolverConditionCases];

    it.each(cases.map((item) => [item.id, item.label, item] as const))('%s: %s', async (_id, _label, item) => {
        const service = createWeatherService();
        const run = () => applyQueryAsync(
            buildCustomKeyResolverQuery(item.input),
            buildCustomKeyResolverRecords(item.root),
            // A, B and C declared on the schema, E in the map.
            createDeclaredKeyResolvers(item.root, service),
        );

        if (!Array.isArray(item.expected)) {
            await expectCustomKeyRefusal(run, item.expected);

            return;
        }

        const output = await run();

        expect(projectCustomKeyRecords(output.data, item.root)).toEqual(item.expected);
        expect(service.sortedCalls()).toEqual(item.calls ?? []);
    });

    it.each(cases.filter((item) => Array.isArray(item.expected)).map((item) => [item.id, item.label, item] as const))('%s: %s (a page)', async (_id, _label, item) => {
        const service = createWeatherService();
        const output = await applyQueryAsync(
            buildCustomKeyResolverQuery(item.input, customKeyResolverPage),
            buildCustomKeyResolverRecords(item.root),
            { keyResolvers: createCustomKeyResolvers(service), ...createCustomKeyResolverSchema(item.root) },
        );
        const expected = item.expected as ObjectLiteral[];

        expect(projectCustomKeyRecords(output.data, item.root)).toEqual(pageCustomKeyRecords(expected));
        expect(output.total).toBe(expected.length);
        expect(service.sortedCalls()).toEqual(pageCustomKeyCalls(item));
    });

    it.each([
        // the items of one user reference one combination, read once.
        ['users', ['id', 'handle']],
        ['items', ['id', 'user.handle']],
    ] as const)('reads a remote key referenced by two columns (%s)', async (root, fields) => {
        const { calls, resolver } = createMatrixResolver('remote-two')!;
        const output = await applyQueryAsync(
            buildCustomKeyResolverQuery({ fields: [...fields] }),
            buildCustomKeyResolverRecords(root),
            { keyResolvers: { user: [resolver] }, ...createCustomKeyResolverSchema(root) },
        );
        const handle = (user: ObjectLiteral) => (user.realm_id === null ? null : handleOf(user.realm_id, user.email));

        expect(projectCustomKeyRecords(output.data, root)).toEqual(root === 'users' ?
            customKeyResolverData.users.map((user) => ({ id: user.id, handle: handle(user) })) :
            customKeyResolverData.items.map((item) => ({
                id: item.id,
                user: { handle: handle(customKeyResolverData.users.find((user) => user.id === item.user_id)!) },
            })));
        // a user without a realm references nothing.
        expect(calls).toEqual([['[1,"1@example.com"]', '[1,"4@example.com"]', '[2,"3@example.com"]']]);
    });

    it('applies a synchronous resolver synchronously, and refuses an asynchronous read there', () => {
        const service = createWeatherService();
        const options = { keyResolvers: createCustomKeyResolvers(service), schema: 'user' };
        const records = buildCustomKeyResolverRecords('users');

        expect(applyQuery(defineQuery({ fields: ['id', 'contact'] }), records, options).data)
            .toEqual(records.map((record) => ({ id: record.id, contact: computeContactValues(record).contact })));

        expect(() => applyQuery(defineQuery({ fields: ['id', 'temperature'] }), records, options))
            .toThrow(expect.objectContaining({ feature: 'key-resolver:async-mount', issues: [] }));
    });

    it('reads each load of a page once the earlier loads mounted', async () => {
        const events : string[] = [];
        // the first resolver mounts the property the second correlates on.
        const external : MemoryKeyResolver = {
            has: (key) => key.name === 'externalId',
            planLoads: (request) => (request.keys.length > 0 ? [{}] : []),
            mount: (entities) => {
                events.push('mount:external');

                for (const entity of entities) {
                    entity.externalId = `x${entity.id}`;
                }
            },
        };
        const remote = (async: boolean) : MemoryKeyResolver => ({
            has: (key) => key.name === 'remote',
            planLoads: (request) => (request.keys.length > 0 ? [{
                reference: 'externalId',
                fetch: (ids) => {
                    events.push(`fetch:${ids.join(',')}`);

                    const rows = ids.map((id) => ({ id, value: `${String(id)}!` }));

                    return async ? Promise.resolve(rows) : rows;
                },
            }] : []),
            mount: (entities, { rows, referenceOf }) => {
                events.push('mount:remote');

                for (const entity of entities) {
                    entity.remote = rows.find((row) => row.id === referenceOf(entity))?.value ?? null;
                }
            },
        });
        const query = defineQuery({ fields: ['id', 'externalId', 'remote'] });
        const records = [{ id: 1 }, { id: 2 }];
        const expected = [
            {
                id: 1,
                externalId: 'x1',
                remote: 'x1!',
            },
            {
                id: 2,
                externalId: 'x2',
                remote: 'x2!',
            },
        ];

        expect(applyQuery(query, records, { keyResolvers: { record: [external, remote(false)] }, schema: 'record' }).data).toEqual(expected);
        expect(events).toEqual(['mount:external', 'fetch:x1,x2', 'mount:remote']);

        events.length = 0;

        expect((await applyQueryAsync(query, records, { keyResolvers: { record: [external, remote(true)] }, schema: 'record' })).data)
            .toEqual(expected);
        expect(events).toEqual(['mount:external', 'fetch:x1,x2', 'mount:remote']);
    });

    it('mounts onto a copy of a record two records share, never onto the input', async () => {
        const service = createWeatherService();
        const shared = { id: 1, email: '1@example.com' };
        const records = [{ id: 1, user: shared }, { id: 2, user: shared }];
        const output = await applyQueryAsync(
            defineQuery({ fields: ['id', 'user.temperature', 'user.contact'] }),
            records,
            { keyResolvers: createCustomKeyResolvers(service), ...createCustomKeyResolverSchema('items') },
        );

        expect(output.data).toEqual([
            { id: 1, user: { temperature: temperatureOf(1), contact: 'mailto:1@example.com' } },
            { id: 2, user: { temperature: temperatureOf(1), contact: 'mailto:1@example.com' } },
        ]);
        expect(shared).toEqual({ id: 1, email: '1@example.com' });
        expect(service.calls).toEqual([[1]]);
    });

    it('reads a reference and a required column naming a nested property, an embedded primary key say', async () => {
        const resolver : MemoryKeyResolver = {
            has: (key) => key.name === 'code',
            planLoads: (request) => (request.keys.length > 0 ? [{
                reference: 'identity.id',
                // the records keep every property: any path is one of them.
                requires: ['identity.id'],
                fetch: (references) => references.map((reference) => ({ reference, code: `#${String(reference)}` })),
            }] : []),
            mount: (entities, { rows, referenceOf }) => {
                for (const entity of entities) {
                    entity.code = rows.find((row) => row.reference === referenceOf(entity))?.code ?? null;
                }
            },
        };
        const records = [{ identity: { id: 'b1' } }, { identity: { id: 'b2' } }];

        expect((await applyQueryAsync(defineQuery({ fields: ['code'] }), records, { keyResolvers: { record: [resolver] }, schema: 'record' })).data)
            .toEqual([{ code: '#b1' }, { code: '#b2' }]);
    });

    it('reads a reference naming a property with an escaped dot as that one property', async () => {
        const resolver : MemoryKeyResolver = {
            has: (key) => key.name === 'code',
            planLoads: (request) => (request.keys.length > 0 ? [{
                reference: 'a\\.b',
                fetch: (references) => references.map((reference) => ({ reference, code: `#${String(reference)}` })),
            }] : []),
            mount: (entities, { rows, referenceOf }) => {
                for (const entity of entities) {
                    entity.code = rows.find((row) => row.reference === referenceOf(entity))?.code ?? null;
                }
            },
        };
        const records = [{ 'a.b': 7, a: { b: 8 } }];

        expect((await applyQueryAsync(defineQuery({ fields: ['code'] }), records, { keyResolvers: { record: [resolver] }, schema: 'record' })).data)
            .toEqual([{ code: '#7' }]);
    });

    it('refuses a load reading rows without a reference', () => {
        const resolver : MemoryKeyResolver = {
            has: (key) => key.name === 'temperature',
            planLoads: () => [{ fetch: () => [] }],
            mount: () => undefined,
        };

        expect(() => applyQuery(defineQuery({ fields: ['temperature'] }), [{ id: 1 }], { keyResolvers: { user: [resolver] }, schema: 'user' }))
            .toThrow(expect.objectContaining({ feature: 'key-load:reference' }));
    });

    it('binds a read to the schema of its query, refusing one with resolvers but no schema', () => {
        const keyResolvers = createCustomKeyResolvers(createWeatherService());
        const records = buildCustomKeyResolverRecords('items');
        const query = defineQuery({ fields: ['id', 'user.contact'] });

        // a server configuration fault, whatever the read names: no
        // issue trace.
        expect(() => applyQuery(defineQuery({ fields: ['id'] }), records, { keyResolvers }))
            .toThrow(expect.objectContaining({ feature: 'key-resolver:schema', issues: [] }));
        expect(applyQuery(query, records, { keyResolvers, ...createCustomKeyResolverSchema('items') }).data[0])
            .toEqual({ id: 1, user: { contact: contactOf('1@example.com') } });
        // an empty map registers no resolver: a property of the user.
        expect(applyQuery(query, records, { keyResolvers: {} }).data[0]).toEqual({ id: 1, user: {} });
    });

    it('maps the relations through a schema object the read is given, registered or not', () => {
        const registry = new SchemaRegistry();

        // the registered `item` maps no `author`.
        registry.add(defineSchema({ name: 'item' }));
        registry.add(defineSchema({ name: 'user' }));

        const parser = new SimpleParser(registry);
        const keyResolvers = { user: [contactKey] };
        const records = [{ id: 1, author: { email: '1@example.com' } }];
        const item = defineSchema({ name: 'item', schemaMapping: { author: 'user' } });
        const query = parser.parse({ fields: ['id', 'author.contact'] }, { schema: item });

        // a named schema object, registered under its name or not.
        expect(applyQuery(query, records, {
            keyResolvers, 
            schema: item, 
            registry, 
        }).data)
            .toEqual([{ id: 1, author: { contact: contactOf('1@example.com') } }]);
        // one without a name maps the relations alike.
        expect(applyQuery(query, records, {
            keyResolvers, 
            schema: defineSchema({ schemaMapping: { author: 'user' } }), 
            registry, 
        }).data)
            .toEqual([{ id: 1, author: { contact: contactOf('1@example.com') } }]);
        // the registered `item` maps no `author`: its keys are properties.
        expect(applyQuery(query, records, {
            keyResolvers, 
            schema: 'item', 
            registry, 
        }).data)
            .toEqual([{ id: 1, author: {} }]);
    });

    it('serves the resolvers a schema declares through the schema options, and none without', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({ name: 'item', schemaMapping: { author: 'user' } }));
        registry.add(defineSchema({ name: 'user', keyResolvers: [contactKey] }));

        const query = defineQuery({ fields: ['id', 'author.contact'] });
        const records = [{ id: 1, author: { email: '1@example.com' } }];

        expect(applyQuery(query, records, { schema: 'item', registry }).data)
            .toEqual([{ id: 1, author: { contact: contactOf('1@example.com') } }]);
        // no schema information: `contact` is a property of the author.
        expect(applyQuery(query, records).data).toEqual([{ id: 1, author: {} }]);
    });

    describe('a filter answering a condition', () => {
        // a null age is no adult, and no minor either.
        const people = [{ id: 1, age: 30 }, { id: 2, age: 10 }, { id: 3, age: null }];
        const adult : MemoryKeyResolver = {
            has: (key) => key.name === 'isAdult',
            condition: (_key, plan) => {
                if (plan.kind !== 'compare' || plan.value !== true) {
                    throw new Error('unexpected leaf');
                }

                return gte('age', 18);
            },
            planLoads: () => [],
            mount: () => undefined,
        };
        const read = (filters: ICondition, keyResolvers = { person: [adult] }) => applyQuery(
            defineQuery({ fields: ['id'], filters }),
            people,
            { keyResolvers, schema: 'person' },
        ).data;

        it('lowers the condition a low-level resolver answers, negating the positive leaf null-inclusive', () => {
            expect(read(eq('isAdult', true))).toEqual([{ id: 1 }]);
            // the resolver sees the positive leaf: a null age matches ne.
            expect(read(ne('isAdult', true))).toEqual([{ id: 2 }, { id: 3 }]);
        });

        it('refuses a condition reading a claimed key: no key resolves through another', () => {
            const loop = defineComputedKey({
                name: 'isGrownUp',
                compute: () => null,
                condition: () => eq('isAdult', true),
            });

            // a server configuration fault: no issue trace.
            expect(() => read(eq('isGrownUp', true), { person: [adult, loop] as never }))
                .toThrow(expect.objectContaining({ feature: 'filters:key-resolver-condition', issues: [] }));
        });

        it('refuses a claimed key or a condition of its own class inside an elemMatch of the answer', () => {
            class Near extends Condition<number> {
                constructor() {
                    super('near', 1);
                }
            }

            const registry = new SchemaRegistry();

            registry.add(defineSchema({ name: 'user', schemaMapping: { items: 'item' } }));
            registry.add(defineSchema({ name: 'item' }));

            const isCheap = defineComputedKey({
                name: 'isCheap',
                compute: () => null,
                condition: () => eq('price', 1),
            });
            const keys = (answer: ICondition) => ({
                user: [defineComputedKey({
                    name: 'hasCheap',
                    compute: () => null,
                    condition: () => answer,
                })],
                item: [isCheap],
            });
            const run = (answer: ICondition) => applyQuery(
                defineQuery({ filters: eq('hasCheap', true) }),
                [{ id: 1, items: [{ price: 1 }] }],
                {
                    keyResolvers: keys(answer),
                    schema: 'user',
                    registry,
                },
            );
            const refusal = expect.objectContaining({ feature: 'filters:key-resolver-condition', issues: [] });

            expect(() => run(elemMatch('items', eq('isCheap', true)))).toThrow(refusal);
            expect(() => run(elemMatch('items', new Near()))).toThrow(refusal);
            // an empty interior keeps its target: the to-many relation is refused.
            expect(() => run(elemMatch('items', or()))).toThrow(refusal);
        });

        it('refuses an answer that is no condition, and a fragment that is no predicate', () => {
            const answer = (value: unknown) : MemoryKeyResolver => ({
                has: (key) => key.name === 'isAdult',
                condition: () => value as ICondition,
                planLoads: () => [],
                mount: () => undefined,
            });
            const fragment = (value: unknown) : MemoryKeyResolver => ({
                has: (key) => key.name === 'isAdult',
                filter: () => value as never,
                planLoads: () => [],
                mount: () => undefined,
            });

            for (const value of [Promise.resolve(gte('age', 18)), {
                operator: 'gte',
                field: 'age',
                value: 18,
            }]) {
                expect(() => read(eq('isAdult', true), { person: [answer(value)] }))
                    .toThrow(expect.objectContaining({ feature: 'filters:key-resolver-condition', issues: [] }));
            }

            // a condition is no fragment: it belongs to `condition`.
            expect(() => read(eq('isAdult', true), { person: [fragment(gte('age', 18))] }))
                .toThrow(expect.objectContaining({ feature: 'filters:key-resolver-fragment', issues: [] }));
        });
    });

    describe('the condition a key filter answers', () => {
        it.each(keyConditionCases.map((item) => [item.id, item.label, item] as const))('%s: %s', async (_id, _label, item) => {
            const run = () => applyQuery(buildKeyConditionQuery(item), buildKeyResolverParityRecords(item.root), {
                keyResolvers: createKeyConditionResolvers(),
                ...createKeyResolverParitySchema(item.root),
                ...(item.caseSensitive ? { caseSensitive: item.caseSensitive } : {}),
            }).data;

            if (!Array.isArray(item.expected)) {
                await expectKeyConditionRefusal(run, item.expected);

                return;
            }

            expect(run().map((record) => record.id)).toEqual(item.expected);
        });
    });
});
