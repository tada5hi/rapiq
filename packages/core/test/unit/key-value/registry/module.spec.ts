/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    ErrorCode,
    KeyValueSourceRegistry,
    flatKeyValueMount,
} from '../../../../src';
import type { KeyValueRowReader, KeyValueSource } from '../../../../src';

function expectOverlap(fn: () => unknown) {
    let error : unknown;

    try {
        fn();
    } catch (e) {
        error = e;
    }

    expect(error).toBeInstanceOf(AdapterError);
    expect((error as AdapterError).code).toEqual(ErrorCode.FEATURE_UNSUPPORTED);
    expect((error as { feature?: string }).feature).toEqual('key-value:overlap');
}

type Source = KeyValueSource & { id: string };

function build(mount = flatKeyValueMount(['clientId']), id = 't'): Source {
    return {
        id,
        mount,
        decode: (row) => row.value,
        encode: (operand) => ({ value: String(operand) }),
    };
}

describe('src/key-value/registry', () => {
    describe('flat', () => {
        it('serves exactly the declared names', () => {
            const mount = flatKeyValueMount(['clientId']);

            expect(mount.resolve('clientId')).toBe('clientId');
            expect(mount.resolve('other')).toBeUndefined();
            expect(mount.names).toEqual(['clientId']);

            const entity: Record<string, unknown> = {};

            mount.apply(entity, { clientId: 'a' });
            expect(entity).toEqual({ clientId: 'a' });
        });

        it('mounts __proto__ as an own property without replacing the prototype', () => {
            class Entity {
                id = 1;
            }

            const entity = new Entity() as Entity & Record<string, unknown>;
            const values : Record<string, unknown> = Object.create(null);

            const proto = '__proto__';

            values[proto] = { polluted: true };
            flatKeyValueMount(['__proto__']).apply(entity, values);

            expect(Object.getPrototypeOf(entity)).toBe(Entity.prototype);
            expect(Object.getOwnPropertyDescriptor(entity, '__proto__')?.value).toEqual({ polluted: true });
            expect((entity as Record<string, unknown>).polluted).toBeUndefined();

            // a missing row mounts null, which must not null the prototype.
            const missing : Record<string, unknown> = Object.create(null);

            missing[proto] = null;
            flatKeyValueMount(['__proto__']).apply(entity, missing);

            expect(Object.getPrototypeOf(entity)).toBe(Entity.prototype);
            expect(Object.getOwnPropertyDescriptor(entity, '__proto__')?.value).toBeNull();
        });
    });

    describe('KeyValueSourceRegistry', () => {
        it('resolves undotted keys only', () => {
            const t1 = build();
            const registry = new KeyValueSourceRegistry([t1]);

            expect(registry.size).toBe(1);
            expect(registry.resolve('clientId')).toEqual({
                source: t1,
                scope: '',
                key: 'clientId', 
                name: 'clientId', 
            });
            expect(registry.resolve('realm.clientId')).toBeUndefined();
            expect(registry.resolve('id')).toBeUndefined();
        });

        it('never resolves a dotted key through a mount without a relation, even an open one', () => {
            const open = { resolve: (k: string) => k, apply: () => {} };
            const table = build(open);
            const registry = new KeyValueSourceRegistry([table]);

            expect(registry.resolve('realm.name')).toBeUndefined();
            expect(registry.resolve('app.theme')).toBeUndefined();
            expect(registry.resolve('name')).toEqual({
                source: table,
                scope: '',
                key: 'name',
                name: 'name',
            });
        });

        it('refuses intersecting names', () => {
            // a server configuration fault, not a client key refusal.
            expectOverlap(() => new KeyValueSourceRegistry([build(flatKeyValueMount(['a', 'b'])), build(flatKeyValueMount(['b']))]));
        });

        it('accepts a stored name two custom mounts share under different keys', () => {
            const custom = (key: string) => ({
                resolve: (k: string) => (k === key ? 'value' : undefined),
                apply: () => {},
                names: ['value'],
            });
            const registry = new KeyValueSourceRegistry([build(custom('clientId')), build(custom('tokenUrl'))]);

            expect(registry.resolve('clientId')?.key).toEqual('value');
            expect(registry.resolve('tokenUrl')?.key).toEqual('value');
        });

        it('refuses a key two custom mounts answer', () => {
            const custom = () => ({ resolve: (k: string) => (k === 'x' ? k : undefined), apply: () => {} });
            const registry = new KeyValueSourceRegistry([build(custom()), build(custom())]);

            expectOverlap(() => registry.resolve('x'));
        });

        it('asserts no overlap', () => {
            const registry = new KeyValueSourceRegistry([build()]);

            expectOverlap(() => registry.assertNoOverlap(['id', 'clientId']));
            expect(() => registry.assertNoOverlap(['id'])).not.toThrow();
        });

        it('selects names', () => {
            const t1 = build(flatKeyValueMount(['clientId', 'clientSecret']));
            const registry = new KeyValueSourceRegistry([t1]);

            expect(registry.select([])).toEqual([{
                source: t1, 
                scope: '', 
                names: ['clientId', 'clientSecret'], 
            }]);
            expect(registry.select([{ name: 'clientSecret', operator: '-' }]))
                .toEqual([{
                    source: t1, 
                    scope: '', 
                    names: ['clientId'], 
                }]);
            expect(registry.select([{ name: 'id' }, { name: 'clientId' }]))
                .toEqual([{
                    source: t1, 
                    scope: '', 
                    names: ['clientId'], 
                }]);
            expect(registry.select([{ name: 'id' }])).toEqual([]);
        });

        it('selects all rows when the mount has no names', () => {
            const t1 = build({ resolve: (k) => k, apply: () => {} });

            expect(new KeyValueSourceRegistry([t1]).select([])).toEqual([{
                source: t1, 
                scope: '', 
                names: undefined, 
            }]);
        });

        it('carries the exclusions of a mount without names into the mount', () => {
            let captured : Record<string, unknown> | undefined;
            const t1 = build({
                resolve: (k) => k,
                apply: (_entity, values) => {
                    captured = { ...values };
                },
            });
            const registry = new KeyValueSourceRegistry([t1]);
            const [selection] = registry.select([{ name: 'clientSecret', operator: '-' }]);

            expect(selection!.names).toBeUndefined();

            registry.mount([{ id: 1 }], selection!, [
                {
                    fk: 1,
                    name: 'clientId',
                    value: 'a',
                },
                {
                    fk: 1,
                    name: 'clientSecret',
                    value: 's',
                },
            ], {
                parentOf: (r) => r.id,
                parentOfRow: (r) => r.fk,
                nameOfRow: (r) => r.name,
            });

            expect(captured).toEqual({ clientId: 'a' });
        });

        it('selects stored names for includes and excludes', () => {
            const mount = {
                names: ['client_id', 'token_url'],
                resolve: (k: string) => ({ clientId: 'client_id', tokenUrl: 'token_url' } as Record<string, string>)[k],
                apply: () => {},
            };
            const t1 = build(mount);
            const registry = new KeyValueSourceRegistry([t1]);

            expect(registry.select([{ name: 'clientId' }])).toEqual([{
                source: t1, 
                scope: '', 
                names: ['client_id'], 
            }]);
            expect(registry.select([{ name: 'tokenUrl', operator: '-' }]))
                .toEqual([{
                    source: t1, 
                    scope: '', 
                    names: ['client_id'], 
                }]);
        });

        it('selects nothing when every served name is excluded', () => {
            const t1 = build(flatKeyValueMount(['clientId']));

            expect(new KeyValueSourceRegistry([t1]).select([{ name: 'clientId', operator: '-' }])).toEqual([]);
        });

        it('mounts every row without names, as own properties', () => {
            let captured : Record<string, unknown> | undefined;
            const t1 = build({
                resolve: (k) => k,
                apply: (_entity, values) => {
                    captured = values;
                },
            });
            const registry = new KeyValueSourceRegistry([t1]);
            const rows = [
                {
                    fk: 1, 
                    name: 'clientId', 
                    value: 'a', 
                },
                {
                    fk: 1, 
                    name: '__proto__', 
                    value: 'x', 
                },
            ];

            registry.mount([{ id: 1 }], {
                source: t1, 
                scope: '', 
                names: undefined, 
            }, rows, {
                parentOf: (r) => r.id,
                parentOfRow: (r) => r.fk,
                nameOfRow: (r) => r.name,
            });

            expect(captured).toBeDefined();
            expect(Object.getPrototypeOf(captured)).toBeNull();
            expect(Object.keys(captured!)).toEqual(['clientId', '__proto__']);
            expect(Object.getOwnPropertyDescriptor(captured, '__proto__')?.value).toBe('x');
        });

        it('skips a row whose name is outside the selection', () => {
            const t1 = build(flatKeyValueMount(['clientId', 'tokenUrl']));
            const registry = new KeyValueSourceRegistry([t1]);
            const records: Record<string, unknown>[] = [{ id: 1 }];

            registry.mount(records, {
                source: t1, 
                scope: '', 
                names: ['clientId'], 
            }, [
                {
                    fk: 1, 
                    name: 'clientId', 
                    value: 'a', 
                },
                {
                    fk: 1, 
                    name: 'tokenUrl', 
                    value: 'b', 
                },
            ], {
                parentOf: (r) => r.id,
                parentOfRow: (r) => r.fk,
                nameOfRow: (r) => r.name,
            });

            expect(records[0]).toEqual({ id: 1, clientId: 'a' });
        });

        it('matches parent ids across number, bigint and string keys', () => {
            const t1 = build(flatKeyValueMount(['clientId']));
            const registry = new KeyValueSourceRegistry([t1]);
            const records: Record<string, unknown>[] = [{ id: 1 }, { id: 2n }];

            registry.mount(records, {
                source: t1, 
                scope: '', 
                names: ['clientId'], 
            }, [
                {
                    fk: '1',
                    name: 'clientId',
                    value: 'a',
                },
                {
                    fk: '2',
                    name: 'clientId',
                    value: 'b',
                },
            ], {
                parentOf: (r) => r.id,
                parentOfRow: (r) => r.fk,
                nameOfRow: (r) => r.name,
            });

            expect(records[0]).toEqual({ id: 1, clientId: 'a' });
            expect(records[1]).toEqual({ id: 2n, clientId: 'b' });
        });

        it('matches binary parent ids by their hex form', () => {
            const t1 = build(flatKeyValueMount(['clientId']));
            const registry = new KeyValueSourceRegistry([t1]);
            const records: Record<string, unknown>[] = [{ id: Buffer.from([10, 11]) }];

            registry.mount(records, {
                source: t1, 
                scope: '', 
                names: ['clientId'], 
            }, [
                {
                    fk: new Uint8Array([10, 11]),
                    name: 'clientId',
                    value: 'a',
                },
            ], {
                parentOf: (r) => r.id,
                parentOfRow: (r) => r.fk,
                nameOfRow: (r) => r.name,
            });

            expect(records[0]!.clientId).toEqual('a');
        });

        it('mounts decoded rows and null for the missing', () => {
            const t1 = build(flatKeyValueMount(['clientId', 'tokenUrl']));
            const registry = new KeyValueSourceRegistry([t1]);
            const records: Record<string, unknown>[] = [{ id: 1 }, { id: 2 }];
            const rows = [{
                fk: 1, 
                name: 'clientId', 
                value: 'abc', 
            }];
            const read: KeyValueRowReader = {
                parentOf: (r) => r.id,
                parentOfRow: (r) => r.fk,
                nameOfRow: (r) => r.name,
            };

            registry.mount(records, {
                source: t1, 
                scope: '', 
                names: ['clientId', 'tokenUrl'], 
            }, rows, read);

            expect(records[0]).toEqual({
                id: 1, 
                clientId: 'abc', 
                tokenUrl: null, 
            });
            expect(records[1]).toEqual({
                id: 2, 
                clientId: null, 
                tokenUrl: null, 
            });
        });
    });
});
