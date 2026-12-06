/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '../../../../src';
import { defineRemoteKey } from '../../../../src';
import { hydrate, key } from '../../../data/generic-key';

describe('src/key-resolver/generic/remote', () => {
    it('fetches the values of the distinct references and mounts each by its reference', async () => {
        const calls : unknown[][] = [];
        const temperature = defineRemoteKey({
            name: 'temperature',
            fetch: (ids) => {
                calls.push(ids);

                return new Map(ids.filter((id) => id !== 2).map((id) => [id, Number(id) * 10]));
            },
        });
        const records : ObjectLiteral[] = [{ id: 1 }, { id: 2 }, { id: 1 }];
        const loads = await hydrate(temperature, records, [key('temperature')]);

        expect(loads[0]!.reference).toEqual('id');
        expect(calls).toEqual([[1, 2, 1]]);
        expect(records.map((record) => record.temperature)).toEqual([10, null, 10]);
        expect(temperature.condition).toBeUndefined();
        expect(temperature.filter).toBeUndefined();
    });

    it('keeps references apart by type and value: 1 and \'1\' are two, equal dates one', async () => {
        const at = new Date(0);
        const remote = defineRemoteKey({
            name: 'kind',
            fetch: () => new Map<unknown, unknown>([[1, 'numeric'], ['1', 'textual'], [at, 'date']]),
        });
        const records : ObjectLiteral[] = [{ id: 1 }, { id: '1' }, { id: new Date(0) }];

        await hydrate(remote, records, [key('kind')]);

        expect(records.map((record) => record.kind)).toEqual(['numeric', 'textual', 'date']);
    });

    it('defaults the reference to id on every adapter', () => {
        const options = { name: 'temperature', fetch: () => new Map() };
        const request = { keys: [key('temperature')], whole: false };

        expect(defineRemoteKey(options).planLoads(request, undefined)[0]!.reference).toEqual('id');
        expect(defineRemoteKey({ ...options, reference: ['lat', 'lon'] })
            .planLoads(request, undefined)[0]!.reference).toEqual(['lat', 'lon']);
    });

    it('refuses a fetch answering no Map', async () => {
        const broken = defineRemoteKey({ name: 'temperature', fetch: () => [[1, 20]] as never });

        await expect(hydrate(broken, [{ id: 1 }], [key('temperature')]))
            .rejects.toThrow(expect.objectContaining({ feature: 'key-resolver:fetch', issues: [] }));
    });

    it('mounts a prefix map per reference, {} for a reference without one', async () => {
        const weather = defineRemoteKey({
            name: 'weather.*',
            fetch: (ids) => new Map([[ids[0], { temperature: 20, humidity: 40 }]]),
        });
        const records : ObjectLiteral[] = [{ id: 1 }, { id: 2 }];

        await hydrate(weather, records, [key('weather.humidity')]);

        expect(records.map((record) => record.weather)).toEqual([{ humidity: 40 }, {}]);
    });
});
