/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IKeyResolver, ObjectLiteral } from '@rapiq/core';
import {
    Field,
    FieldOperator,
    Fields,
    Query,
    Relation,
    Relations,
    eq,
    planCondition,
} from '@rapiq/core';
import type {
    KeyRelationContext,
    KeyRelationLoad,
    KeyRelationLoaded,
    KeyRelationSourceOptions,
} from '../../../src';
import {
    BaseKeyRelationResolver,
    KeyResolverRegistry,
    createKeyRelationHydrator,
    planKeyRelationLoads,
} from '../../../src';
import { expectFeature } from '../key-value/utils';

type Where = ObjectLiteral;

/**
 * A resolver whose mount can fail `failures` times (a throw, or with
 * `async` a rejection), and otherwise mounts, with `async` after `delay`.
 */
type Behavior = {
    failures?: number,
    async?: boolean,
    delay?: Promise<unknown>,
};

class RowsRelationResolver extends BaseKeyRelationResolver<KeyRelationContext<Where>, Where> {
    calls = 0;

    behavior : Behavior;

    constructor(options: KeyRelationSourceOptions, behavior: Behavior = {}) {
        super(options);

        this.behavior = behavior;
    }

    override mount(entities: ObjectLiteral[], loaded: Parameters<BaseKeyRelationResolver<KeyRelationContext<Where>, Where>['mount']>[1]) : void | Promise<void> {
        this.calls += 1;

        const { behavior } = this;

        if (behavior.failures && behavior.failures > 0) {
            behavior.failures -= 1;

            if (behavior.async) {
                return Promise.reject(new Error('unavailable'));
            }

            throw new Error('unavailable');
        }

        if (!behavior.async) {
            return super.mount(entities, loaded);
        }

        return Promise.resolve(behavior.delay).then(() => super.mount(entities, loaded));
    }

    protected renderExists(interior: Where | true, negated: boolean) : Where {
        return { [this.relation]: { [negated ? 'none' : 'some']: interior === true ? {} : interior } };
    }

    protected renderKeyEquals(field: string, stored: string) : Where {
        return { [field]: stored };
    }

    protected renderValueEquals(field: string, _path: string, value: unknown) : Where {
        return { [field]: { equals: value } };
    }

    protected renderValuePresent(field: string) : Where {
        return { [field]: { not: null } };
    }
}

// users own settings; a user has a realm, a realm users.
const owners : Record<string, string> = {
    '': 'User',
    realm: 'Realm',
    'realm.users': 'User',
};

const context : KeyRelationContext<Where> = {
    path: '',
    isNullable: () => true,
    bindValue: (_path, value) => value,
    renderCondition: (condition) => JSON.parse(JSON.stringify(condition)),
};

/**
 * A registry of resolvers by schema; the schema of the records at a path
 * is their model.
 */
function registryOf<RESOLVER extends IKeyResolver<KeyRelationContext<Where>, any, any, any>>(resolvers: Record<string, RESOLVER[]>) {
    return new KeyResolverRegistry<KeyRelationContext<Where>, RESOLVER>(resolvers, {
        context: (path) => ({ ...context, path }),
        isRelationPath: (path) => path in owners && path !== '',
        schemaOf: (path) => owners[path],
        // the fields of a user.
        isStored: (key) => owners[key.path] === 'User' && ['id', 'email', 'settings', 'realm'].includes(key.name),
    });
}

function createResolverRegistry(resolvers: RowsRelationResolver[]) {
    const keyResolverRegistry = registryOf({ User: resolvers });

    keyResolverRegistry.validate();

    return keyResolverRegistry;
}

function createKeyResolverRegistry(...options: KeyRelationSourceOptions[]) {
    return createResolverRegistry((options.length > 0 ? options : [{
        relation: 'settings',
        keys: ['locale', 'theme'],
    }])
        .map((item) => new RowsRelationResolver(item)));
}

const settingsSource : KeyRelationSourceOptions = {
    relation: 'settings',
    keys: ['locale', 'theme'],
};

const attributesSource : KeyRelationSourceOptions = {
    relation: 'attributeRows',
    prefix: 'attributes',
};

const readKeys = new Query({ fields: new Fields([new Field('locale'), new Field('attributes')]) });

const buildRecords = () : ObjectLiteral[] => [{
    settings: [{ name: 'locale', value: 'de' }],
    attributeRows: [{ name: 'a', value: 'x' }],
}];

describe('src/key-relation', () => {
    it('renders a filter leaf as a relation filter, its negation as the exact complement', () => {
        const [resolver] = createKeyResolverRegistry().resolvers.User!;
        const plan = planCondition(eq('locale', 'de'))!;

        expect(resolver!.filter({ schema: 'User', name: 'locale' }, plan, context))
            .toEqual({ settings: { some: { AND: [{ name: 'locale' }, { value: { equals: 'de' } }] } } });
        expect(resolver!.filter({ schema: 'User', name: 'locale' }, planCondition(eq('locale', null))!, context))
            .toEqual({ settings: { none: { AND: [{ name: 'locale' }, { value: { not: null } }] } } });
    });

    it('compares an operand with the filter field, the null check with the value field', () => {
        const [resolver] = createKeyResolverRegistry({
            ...settingsSource,
            filterField: 'hash',
            encode: (value) => ({ value: `h:${String(value)}`, fold: false }),
        }).resolvers.User!;

        expect(resolver!.filter({ schema: 'User', name: 'locale' }, planCondition(eq('locale', 'de'))!, context))
            .toEqual({ settings: { some: { AND: [{ name: 'locale' }, { hash: { equals: 'h:de' } }, { value: { not: null } }] } } });
        expect(resolver!.filter({ schema: 'User', name: 'locale' }, planCondition(eq('locale', null))!, context))
            .toEqual({ settings: { none: { AND: [{ name: 'locale' }, { value: { not: null } }] } } });
    });

    it('refuses two resolvers of one schema reading one relation, and a name its records store when the key is read', () => {
        expectFeature(() => createKeyResolverRegistry(
            {
                relation: 'settings', 
                keys: ['locale'], 
            },
            {
                relation: 'settings', 
                keys: ['theme'], 
            },
        ), 'key-value:relation-shared');
        expectFeature(() => createKeyResolverRegistry({
            relation: 'settings',
            keys: ['email'],
        }).resolve('email'), 'key-resolver:overlap');
    });

    it('plans a load per level, refusing a relation of rows the query or the base selects itself', () => {
        const keyResolverRegistry = createKeyResolverRegistry();
        const read = (fields: string[], relations: string[] = []) => new Query({
            fields: new Fields(fields.map((name) => new Field(name))),
            relations: new Relations(relations.map((name) => new Relation(name))),
        });

        expect(planKeyRelationLoads(keyResolverRegistry, read(['id', 'locale', 'realm.users.theme']), ['realm', 'realm.users']).map(({ load, path }) => [path, load.args]))
            .toEqual([
                ['', { where: { name: { in: ['locale'] } } }],
                ['realm.users', { where: { name: { in: ['theme'] } } }],
            ]);

        expectFeature(() => planKeyRelationLoads(keyResolverRegistry, read([], ['settings']), ['settings']), 'key-value:relation-selected');
        expectFeature(() => planKeyRelationLoads(keyResolverRegistry, read(['locale', 'settings.name']), []), 'key-value:relation-selected');
        expectFeature(
            () => planKeyRelationLoads(keyResolverRegistry, read(['locale']), [], (path, relation) => path === '' && relation === 'settings'),
            'key-value:relation-selected',
        );
    });

    it('refuses a relation of rows the request selects with an issue trace, the server\'s own selections without', () => {
        const keyResolverRegistry = createKeyResolverRegistry();
        const fieldset = (...fields: Field[]) => new Query({ fields: new Fields(fields) });
        const refuse = (fn: () => unknown) => {
            try {
                fn();
            } catch (e) {
                return e;
            }

            return expect.unreachable();
        };

        expect(refuse(() => planKeyRelationLoads(keyResolverRegistry, new Query({ relations: new Relations([new Relation('settings')]) }), ['settings']))).toMatchObject({
            feature: 'key-value:relation-selected',
            issues: [expect.objectContaining({ meta: { parameter: 'relations' }, path: ['settings'] })],
        });
        expect(refuse(() => planKeyRelationLoads(keyResolverRegistry, fieldset(new Field('locale'), new Field('settings.name')), [])))
            .toMatchObject({
                feature: 'key-value:relation-selected',
                issues: [expect.objectContaining({ meta: { parameter: 'fields' }, path: ['settings', 'name'] })],
            });

        // a field condition is the server's own, so is the caller's base.
        const conditioned = new Field('email', FieldOperator.INCLUDE, eq('settings.name', 'x'));

        expect(refuse(() => planKeyRelationLoads(keyResolverRegistry, fieldset(new Field('locale'), conditioned), [])))
            .toMatchObject({ feature: 'key-value:relation-selected', issues: [] });
        expect(refuse(() => planKeyRelationLoads(keyResolverRegistry, fieldset(new Field('locale')), [], () => true)))
            .toMatchObject({ feature: 'key-value:relation-selected', issues: [] });
    });

    /**
     * A custom resolver serving `label` from the record's own `email`
     * and `tags` from the rows of the `tagRows` relation.
     */
    function createCustomResolver(log: KeyRelationLoaded[]) : IKeyResolver<KeyRelationContext<Where>, Where, KeyRelationLoad[], KeyRelationLoaded> {
        return {
            has: (key) => key.name === 'label' || key.name === 'tags',
            planLoads: (request) => request.keys.map((key) => (key.name === 'label' ?
                { requires: ['email'] } :
                { relation: 'tagRows' })),
            mount: (entities, loaded) => {
                log.push(loaded);

                for (const entity of entities) {
                    if (loaded.load.relation) {
                        entity.tags = loaded.rows
                            .filter((row) => loaded.recordOf(row) === entity)
                            .map((row) => row.name);
                    } else {
                        entity.label = `<${entity.email}>`;
                    }
                }
            },
        };
    }

    it('mounts a load without a relation with no rows, and hands a relation load its rows', () => {
        const log : KeyRelationLoaded[] = [];
        const registry = registryOf({ User: [createCustomResolver(log)] });
        const query = new Query({ fields: new Fields([new Field('id'), new Field('label'), new Field('tags')]) });
        const items = planKeyRelationLoads(registry, query, []);

        expect(items.map(({ load, path }) => [path, load])).toEqual([['', { requires: ['email'] }], ['', { relation: 'tagRows' }]]);

        const hydrate = createKeyRelationHydrator(items, [{ path: '', key: 'email' }]);
        const first : ObjectLiteral = {
            id: 1, 
            email: 'a@x', 
            tagRows: [{ name: 'red' }, { name: 'blue' }], 
        };
        const second : ObjectLiteral = {
            id: 2, 
            email: 'b@x', 
            tagRows: [], 
        };

        hydrate([first, second]);

        expect(log[0]).toMatchObject({ rows: [] });
        expect(log[1]!.rows).toEqual([{ name: 'red' }, { name: 'blue' }]);
        // the column the load required is dropped once every load mounted.
        expect([first, second]).toEqual([
            {
                id: 1, 
                label: '<a@x>', 
                tags: ['red', 'blue'], 
            },
            {
                id: 2, 
                label: '<b@x>', 
                tags: [], 
            },
        ]);
    });

    it('strips the required columns when a mount fails, and puts them back for the retry', () => {
        let failures = 1;
        const resolver : IKeyResolver<KeyRelationContext<Where>, Where, KeyRelationLoad[], KeyRelationLoaded> = {
            has: (key) => key.name === 'label',
            planLoads: () => [{ requires: ['email'] }],
            mount: (entities) => {
                if (failures-- > 0) {
                    throw new Error('unavailable');
                }

                for (const entity of entities) {
                    entity.label = `<${entity.email}>`;
                }
            },
        };
        const registry = registryOf({ User: [resolver] });
        const hydrate = createKeyRelationHydrator(
            planKeyRelationLoads(registry, new Query({ fields: new Fields([new Field('label')]) }), []),
            [{ path: '', key: 'email' }],
        );
        const records : ObjectLiteral[] = [{ email: 'a@x' }];

        expect(() => hydrate(records)).toThrow('unavailable');
        // a caller answering the failed records anyway leaks no column.
        expect(records).toEqual([{}]);

        hydrate(records);

        expect(records).toEqual([{ label: '<a@x>' }]);
    });

    it('keeps the required columns of a record two roots share until no mount can read them', async () => {
        const { promise: delay, resolve: release } = Promise.withResolvers<void>();
        let calls = 0;
        const resolver : IKeyResolver<KeyRelationContext<Where>, Where, KeyRelationLoad[], KeyRelationLoaded> = {
            has: (key) => key.name === 'label',
            planLoads: () => [{ requires: ['code'] }],
            mount: (entities) => {
                calls += 1;

                const write = () => {
                    for (const entity of entities) {
                        entity.label = `<${entity.code}>`;
                    }
                };

                // the first mount answers once released, any later one at once.
                if (calls === 1) {
                    return delay.then(write);
                }

                write();

                return undefined;
            },
        };
        const registry = registryOf({ Realm: [resolver] });
        const hydrate = createKeyRelationHydrator(
            planKeyRelationLoads(registry, new Query({ fields: new Fields([new Field('realm.label')]) }), []),
            [{ path: 'realm', key: 'code' }],
        );
        // one realm nested under the records of two calls.
        const realm : ObjectLiteral = { code: 'r1' };

        const first = hydrate([{ id: 1, realm }]);
        const second = hydrate([{ id: 2, realm }]);

        release();

        await Promise.all([first, second]);

        expect(realm).toEqual({ label: '<r1>' });

        // a later call reaching the realm mounts nothing onto it again.
        await hydrate([{ id: 3, realm }]);

        expect(realm).toEqual({ label: '<r1>' });
        expect(calls).toEqual(1);
    });

    describe('a load reading through fetch', () => {
        type FetchResolver = IKeyResolver<KeyRelationContext<Where>, Where, KeyRelationLoad[], KeyRelationLoaded>;

        // a remote value per user, read in one call for the references
        // of the records at a path.
        const remote = (reads: unknown[][], options: { failures?: number, reference?: string | string[] } = {}) : FetchResolver => {
            let { failures = 0 } = options;

            return {
                has: (key) => key.name === 'score',
                planLoads: (request) => request.keys.map(() => ({
                    reference: options.reference ?? 'id',
                    fetch: (references: unknown[]) => {
                        reads.push(references);

                        if (failures-- > 0) {
                            return Promise.reject(new Error('unavailable'));
                        }

                        return references.map((reference) => ({ reference, score: JSON.stringify(reference) }));
                    },
                })),
                mount: (entities, {
                    rows,
                    referenceOf,
                    recordOf,
                }) => {
                    const scores = new Map(rows.map((row) => [row.reference, row.score]));

                    for (const entity of entities) {
                        entity.score = scores.get(referenceOf(entity)) ?? null;
                    }

                    // a fetch load reads no relation of rows.
                    expect(rows.every((row) => typeof recordOf(row) === 'undefined')).toBe(true);
                },
            };
        };
        const plan = (resolver: FetchResolver, fields: string[]) => planKeyRelationLoads(
            registryOf({ User: [resolver], Realm: [resolver] }),
            new Query({ fields: new Fields(fields.map((name) => new Field(name))) }),
            [],
        );

        it('reads the rows for the distinct references of the records, and hands referenceOf to the mount', () => {
            const reads : unknown[][] = [];
            const hydrate = createKeyRelationHydrator(plan(remote(reads), ['email', 'score']), [{ path: '', key: 'id' }]);
            const records : ObjectLiteral[] = [
                { id: 1, email: 'a' },
                { id: 1, email: 'b' },
                { id: null, email: 'c' },
            ];

            expect(hydrate(records)).toBeUndefined();
            expect(reads).toEqual([[1]]);
            // the reference appended for the read is dropped again.
            expect(records).toEqual([
                { email: 'a', score: '1' },
                { email: 'b', score: '1' },
                { email: 'c', score: null },
            ]);
        });

        it('reads one object per distinct combination of a reference of several columns', () => {
            const reads : unknown[][] = [];
            const hydrate = createKeyRelationHydrator(
                plan(remote(reads, { reference: ['realm_id', 'email'] }), ['score']),
                [{ path: '', key: 'realm_id' }, { path: '', key: 'email' }],
            );
            const records : ObjectLiteral[] = [
                { realm_id: 1, email: 'a' },
                { realm_id: 1, email: 'a' },
                { realm_id: null, email: 'a' },
            ];

            hydrate(records);

            expect(reads).toEqual([[{ realm_id: 1, email: 'a' }]]);
            expect(records).toEqual([
                { score: '{"realm_id":1,"email":"a"}' },
                { score: '{"realm_id":1,"email":"a"}' },
                { score: null },
            ]);
        });

        it('never reads without references', () => {
            const reads : unknown[][] = [];
            const hydrate = createKeyRelationHydrator(plan(remote(reads), ['realm.score']), [{ path: 'realm', key: 'id' }]);
            const records : ObjectLiteral[] = [{ realm: null }, { realm: { name: 'x' } }];

            hydrate(records);

            expect(reads).toEqual([]);
            expect(records).toEqual([{ realm: null }, { realm: { name: 'x', score: null } }]);
        });

        it('strips the reference when the read fails, and reads it again for the retry', async () => {
            const reads : unknown[][] = [];
            const hydrate = createKeyRelationHydrator(plan(remote(reads, { failures: 1 }), ['score']), [{ path: '', key: 'id' }]);
            const records : ObjectLiteral[] = [{ id: 7 }];

            await expect(hydrate(records)).rejects.toThrow('unavailable');
            // a caller answering the failed records anyway leaks no column.
            expect(records).toEqual([{}]);

            await hydrate(records);

            expect(reads).toEqual([[7], [7]]);
            expect(records).toEqual([{ score: '7' }]);
        });

        it('refuses a load reading through fetch without a reference, and one reading a relation as well', () => {
            const resolver = (load: KeyRelationLoad) : FetchResolver => ({
                has: (key) => key.name === 'score',
                planLoads: () => [load],
                mount: () => undefined,
            });
            const fetch = () => [];

            expectFeature(() => plan(resolver({ fetch }), ['score']), 'key-load:reference');
            expectFeature(() => plan(resolver({
                reference: 'id',
                relation: 'scoreRows',
                fetch,
            }), ['score']), 'key-load:read');
        });
    });

    it('refuses a load requiring a column that is no field of its records', () => {
        const resolver : IKeyResolver<KeyRelationContext<Where>, Where, KeyRelationLoad[], KeyRelationLoaded> = {
            has: (key) => key.name === 'label',
            planLoads: () => [{ requires: ['realm.name'] }],
            mount: () => undefined,
        };
        const registry = registryOf({ User: [resolver] });

        expectFeature(
            () => planKeyRelationLoads(registry, new Query({ fields: new Fields([new Field('label')]) }), []),
            'key-load:requires',
        );
    });

    it('hydrates each record once and removes the relation of rows', () => {
        const keyResolverRegistry = createKeyResolverRegistry();
        const hydrate = createKeyRelationHydrator(planKeyRelationLoads(keyResolverRegistry, new Query({ fields: new Fields([new Field('locale')]) }), []));
        const records : ObjectLiteral[] = [{ settings: [{ name: 'locale', value: 'de' }, { name: 'LOCALE', value: 'x' }] }];

        hydrate(records);
        hydrate(records);

        expect(records).toEqual([{ locale: 'de' }]);
    });

    it('leaves the records a throwing mount failed for a retry, never mounting a load twice', () => {
        const settings = new RowsRelationResolver(settingsSource);
        const attributes = new RowsRelationResolver(attributesSource, { failures: 1 });
        const hydrate = createKeyRelationHydrator(planKeyRelationLoads(createResolverRegistry([settings, attributes]), readKeys, []));
        const records = buildRecords();

        expect(() => hydrate(records)).toThrow('unavailable');

        // the relations of rows are removed, and put back for the retry.
        expect(records).toEqual([{ locale: 'de' }]);

        hydrate(records);

        expect(records).toEqual([{ locale: 'de', attributes: { a: 'x' } }]);
        expect(settings.calls).toEqual(1);
        expect(attributes.calls).toEqual(2);
    });

    it('leaves the records a rejecting mount failed for a retry', async () => {
        const settings = new RowsRelationResolver(settingsSource);
        const attributes = new RowsRelationResolver(attributesSource, { failures: 1, async: true });
        const hydrate = createKeyRelationHydrator(planKeyRelationLoads(createResolverRegistry([settings, attributes]), readKeys, []));
        const records = buildRecords();

        await expect(hydrate(records)).rejects.toThrow('unavailable');

        expect(records).toEqual([{ locale: 'de' }]);

        await hydrate(records);

        expect(records).toEqual([{ locale: 'de', attributes: { a: 'x' } }]);
        expect(settings.calls).toEqual(1);
        expect(attributes.calls).toEqual(2);
    });

    it('lets an overlapping call wait for the hydrate in progress, and retry what it failed', async () => {
        const { promise: delay, resolve: release } = Promise.withResolvers<void>();
        const attributes = new RowsRelationResolver(attributesSource, { async: true, delay });
        const hydrate = createKeyRelationHydrator(planKeyRelationLoads(createResolverRegistry([attributes]), readKeys, []));
        const records = buildRecords();

        const first = hydrate(records);
        const second = hydrate(records);

        expect(second).toBeInstanceOf(Promise);

        release();

        await second;

        // the second call resolves only once the records are hydrated.
        expect(records).toEqual([{ settings: [{ name: 'locale', value: 'de' }], attributes: { a: 'x' } }]);
        expect(attributes.calls).toEqual(1);

        await first;

        // a failed call in progress: the waiting call hydrates the records.
        const flaky = new RowsRelationResolver(attributesSource, { failures: 1, async: true });
        const retrying = createKeyRelationHydrator(planKeyRelationLoads(createResolverRegistry([flaky]), readKeys, []));
        const page = buildRecords();

        const failing = retrying(page);
        const waiting = retrying(page);

        await expect(failing).rejects.toThrow('unavailable');
        await waiting;

        expect(page[0]!.attributes).toEqual({ a: 'x' });
        expect(page[0]).not.toHaveProperty('attributeRows');
        expect(flaky.calls).toEqual(2);
    });
});
