/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ConditionPlan, ObjectLiteral, SchemaKey } from '@rapiq/core';
import { computedKey, gte, remoteKey } from '@rapiq/core';
import type { KeyLoaded } from '../../../src';
import { KeyResolverRegistry } from '../../../src';
import type { DeclaredKeyLoad } from '../../../src/declaration/types';
import { DeclaredKeyResolver, interpretKeyDeclaration, isDeclaredKeyResolver } from '../../../src/declaration/module';

const context = (path = '') => ({ path });

const key = (name: string, excluded = false) : SchemaKey => ({
    schema: 'user',
    name,
    ...(excluded ? { excluded } : {}),
});

/**
 * Plan and mount one load of `resolver` for `records`, the way an
 * adapter does: the fetch with the distinct references, the mount with
 * the rows it answered.
 */
async function hydrate(
    resolver: DeclaredKeyResolver,
    records: ObjectLiteral[],
    keys: SchemaKey[],
    whole = false,
) : Promise<DeclaredKeyLoad[]> {
    const loads = resolver.planLoads({ keys, whole });

    for (const load of loads) {
        const read = (record: ObjectLiteral) => {
            const columns = typeof load.reference === 'string' ? [load.reference] : load.reference || [];

            return columns.length === 1 ? record[columns[0]!] : Object.fromEntries(columns.map((column) => [column, record[column]]));
        };
        const references = records.map(read);
        const rows = load.fetch ? await load.fetch(references) : [];
        const loaded : KeyLoaded<DeclaredKeyLoad> = {
            load,
            rows,
            referenceOf: (record) => references[records.indexOf(record)],
        };

        resolver.mount(records, loaded);
    }

    return loads;
}

describe('src/declaration', () => {
    describe('computedKey', () => {
        const fullName = new DeclaredKeyResolver(computedKey({
            name: 'fullName',
            requires: ['first', 'last'],
            compute: (record) => (record.first ? `${record.first} ${record.last}` : null),
        }));
        const display = new DeclaredKeyResolver(computedKey({
            name: 'display.*',
            requires: ['email', 'id'],
            compute: (record) => ({ contact: `mailto:${record.email}`, label: `#${record.id}` }),
        }));

        it('claims its name, or the prefix and every key below it', () => {
            expect(fullName.has(key('fullName'))).toBe(true);
            expect(fullName.has(key('first'))).toBe(false);
            expect(display.has(key('display'))).toBe(true);
            expect(display.has(key('display.contact'))).toBe(true);
            expect(display.has(key('contact'))).toBe(false);
        });

        it('requires its columns and mounts what compute answers, null for nothing', async () => {
            const records : ObjectLiteral[] = [{ first: 'Ada', last: 'Lovelace' }, { first: null }];
            const loads = await hydrate(fullName, records, [key('fullName')]);

            expect(loads).toEqual([expect.objectContaining({ requires: ['first', 'last'] })]);
            expect(loads[0]!.reference).toBeUndefined();
            expect(records.map((record) => record.fullName)).toEqual(['Ada Lovelace', null]);
        });

        it('loads a flat key for records read whole, never a prefix', async () => {
            expect(fullName.planLoads({ keys: [], whole: true })).toHaveLength(1);
            expect(display.planLoads({ keys: [], whole: true })).toEqual([]);
            expect(fullName.planLoads({ keys: [], whole: false })).toEqual([]);
        });

        it('mounts the requested keys of a prefix map, without the excluded ones', async () => {
            const whole : ObjectLiteral[] = [{ id: 1, email: 'a@b' }];
            const named : ObjectLiteral[] = [{ id: 1, email: 'a@b' }];
            const rest : ObjectLiteral[] = [{ id: 1, email: 'a@b' }];

            await hydrate(display, whole, [key('display')]);
            await hydrate(display, named, [key('display.label')]);
            await hydrate(display, rest, [key('display'), key('display.label', true)]);

            expect(whole[0]!.display).toEqual({ contact: 'mailto:a@b', label: '#1' });
            expect(named[0]!.display).toEqual({ label: '#1' });
            expect(rest[0]!.display).toEqual({ contact: 'mailto:a@b' });
        });

        it('serves no filter without one', () => {
            expect(fullName.condition).toBeUndefined();
            expect('filter' in fullName).toBe(false);
        });

        it('answers a filter leaf with the condition its filter answers', () => {
            const plans : ConditionPlan[] = [];
            const isAdult = new DeclaredKeyResolver(computedKey({
                name: 'isAdult',
                requires: ['age'],
                compute: (record) => record.age >= 18,
                filter: (plan) => {
                    plans.push(plan);

                    return plan.kind === 'compare' && plan.value === true ? gte('age', 18) : undefined;
                },
            }));
            const plan : ConditionPlan = {
                kind: 'compare',
                op: 'eq',
                field: 'isAdult',
                value: true,
                caseFold: false,
                negated: false,
            };

            expect(isAdult.condition!(key('isAdult'), plan)).toEqual(gte('age', 18));
            expect(isAdult.condition!(key('isAdult'), { ...plan, value: 'yes' })).toBeUndefined();
            expect(plans).toEqual([plan, { ...plan, value: 'yes' }]);
        });

        it('freezes the columns it requires', () => {
            const requires = ['age'];
            const declaration = computedKey({
                name: 'isAdult',
                requires,
                compute: () => null,
            });

            requires.push('email');

            expect(declaration.requires).toEqual(['age']);
            expect(Object.isFrozen(declaration.requires)).toBe(true);
        });
    });

    describe('remoteKey', () => {
        it('fetches the values of the distinct references and mounts each by its reference', async () => {
            const calls : unknown[][] = [];
            const temperature = new DeclaredKeyResolver(remoteKey({
                name: 'temperature',
                fetch: (ids) => {
                    calls.push(ids);

                    return new Map(ids.filter((id) => id !== 2).map((id) => [id, Number(id) * 10]));
                },
            }));
            const records : ObjectLiteral[] = [{ id: 1 }, { id: 2 }, { id: 1 }];
            const loads = await hydrate(temperature, records, [key('temperature')]);

            expect(loads[0]!.reference).toEqual('id');
            expect(calls).toEqual([[1, 2, 1]]);
            expect(records.map((record) => record.temperature)).toEqual([10, null, 10]);
            expect(temperature.condition).toBeUndefined();
            expect('filter' in temperature).toBe(false);
        });

        it('defaults the reference to id on every adapter', () => {
            const declaration = remoteKey({ name: 'temperature', fetch: () => new Map() });
            const request = { keys: [key('temperature')], whole: false };

            expect(new DeclaredKeyResolver(declaration).planLoads(request)[0]!.reference).toEqual('id');
            expect(new DeclaredKeyResolver(remoteKey({ ...declaration, reference: ['lat', 'lon'] }))
                .planLoads(request)[0]!.reference).toEqual(['lat', 'lon']);
        });

        it('mounts a prefix map per reference, {} for a reference without one', async () => {
            const weather = new DeclaredKeyResolver(remoteKey({
                name: 'weather.*',
                fetch: (ids) => new Map([[ids[0], { temperature: 20, humidity: 40 }]]),
            }));
            const records : ObjectLiteral[] = [{ id: 1 }, { id: 2 }];

            await hydrate(weather, records, [key('weather.humidity')]);

            expect(records.map((record) => record.weather)).toEqual([{ humidity: 40 }, {}]);
        });
    });

    it('refuses two declarations of one schema serving one name', () => {
        const registry = new KeyResolverRegistry({
            user: [
                computedKey({ name: 'contact', compute: () => null }),
                remoteKey({ name: 'contact', fetch: () => new Map() }),
            ],
        }, { context, isRelationPath: () => false });

        expect(() => registry.validate()).toThrow(expect.objectContaining({ feature: 'key-value:overlap' }));
    });

    it('serves a declaration through one resolver for every registry, the reference defaulting to id', () => {
        const declaration = remoteKey({ name: 'temperature', fetch: () => new Map() });
        const registry = new KeyResolverRegistry({ user: [declaration] }, {
            context,
            isRelationPath: (path) => path === 'user',
            schemaOf: (path) => (path === 'user' ? 'user' : 'item'),
        });
        const resolved = registry.resolve('user.temperature');

        expect(isDeclaredKeyResolver(resolved.resolver)).toBe(true);
        expect(resolved.resolver).toBe(interpretKeyDeclaration(declaration));
        expect(new KeyResolverRegistry({ user: [declaration] }, { context, isRelationPath: () => false }).resolvers.user)
            .toEqual([resolved.resolver]);
        expect(registry.planLoads([{
            resolver: resolved.resolver!,
            key: resolved.key!,
            path: 'user',
        }], []))
            .toEqual([expect.objectContaining({ path: 'user', load: expect.objectContaining({ reference: 'id' }) })]);
    });
});
