/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { createReadCompletion } from '../../../src';

describe('src/fields/complete.ts', () => {
    const fetchRows = () => [{
        id: 1, 
        kind: 'a', 
        secret: 's', 
    }, {
        id: 2, 
        kind: 'b', 
        secret: 't', 
    }];

    it('should hydrate, redact, then strip, in place', async () => {
        const order : string[] = [];
        const { complete } = createReadCompletion({
            hydrate: (records) => {
                order.push('hydrate');

                for (const record of records) {
                    record.locale = 'de';
                }
            },
            redact: (records) => {
                order.push('redact');

                // the operand is still there while the conditions run
                expect(records.every((record) => typeof record.kind === 'string')).toBe(true);

                for (const record of records) {
                    if (record.kind !== 'a') {
                        delete record.secret;
                    }
                }
            },
            strip: [{ path: '', name: 'kind' }],
        });

        const rows = fetchRows();
        const [first] = rows;

        await complete(rows);

        expect(rows[0]).toBe(first);
        expect(rows).toEqual([
            {
                id: 1, 
                secret: 's', 
                locale: 'de', 
            },
            { id: 2, locale: 'de' },
        ]);
        expect(order).toEqual(['hydrate', 'redact']);
    });

    it('should not load the records a hydrate of the read mounted again', async () => {
        const hydrate = vi.fn();
        const output = createReadCompletion({ hydrate, strip: [] });
        const rows = fetchRows();

        await output.hydrate(rows);
        await output.complete(rows);

        expect(hydrate).toHaveBeenCalledTimes(1);

        const more = fetchRows();

        await output.complete(more);

        expect(hydrate).toHaveBeenCalledTimes(2);
        expect(hydrate.mock.calls[1]![0]).toEqual(more);
    });

    it('should load again after a hydrate that failed', async () => {
        let fail = true;
        const hydrate = vi.fn(() => {
            if (!fail) {
                return;
            }

            fail = false;

            throw new Error('down');
        });
        const output = createReadCompletion({ hydrate, strip: [] });
        const rows = fetchRows();

        await expect(output.hydrate(rows)).rejects.toThrow('down');
        await output.complete(rows);

        expect(hydrate).toHaveBeenCalledTimes(2);
    });
});
