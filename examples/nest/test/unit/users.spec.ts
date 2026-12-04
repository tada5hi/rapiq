/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { INestApplication } from '@nestjs/common';
import { defineQuery } from '@rapiq/core';
import { createApp } from '../../src/app.ts';
import { codec } from '../../src/codec.ts';
import type { User } from '../../src/users/user.entity.ts';

describe('GET /users', () => {
    let app: INestApplication;
    let baseURL: string;

    beforeAll(async () => {
        app = await createApp({ logger: false });
        await app.listen(0, '127.0.0.1');
        baseURL = await app.getUrl();
    });

    afterAll(async () => {
        await app.close();
    });

    const get = async (search: string) => {
        const response = await fetch(`${baseURL}/users${search}`);

        return { status: response.status, body: await response.json() };
    };

    it('should apply the schema defaults without a query string', async () => {
        const { status, body } = await get('');

        expect(status).toBe(200);
        expect(body.meta).toEqual({
            total: 4, 
            limit: 50, 
            offset: 0, 
        });
        expect(body.data.map((item: User) => item.id)).toEqual([4, 3, 2, 1]);

        for (const item of body.data) {
            expect(Object.keys(item).sort()).toEqual(['id', 'name']);
        }
    });

    it('should filter and sort', async () => {
        const { status, body } = await get('?filter[age]=>=18&sort=-age');

        expect(status).toBe(200);
        expect(body.data.map((item: User) => item.name)).toEqual(['bob', 'admin', 'carol']);
    });

    it('should filter through a relation', async () => {
        const { status, body } = await get('?filter[realm.name]=tenant&sort=name');

        expect(status).toBe(200);
        expect(body.data.map((item: User) => item.name)).toEqual(['alice', 'bob']);
    });

    it('should include a relation with sparse fields', async () => {
        const { status, body } = await get('?include=realm&fields[realm]=name');

        expect(status).toBe(200);
        expect(body.data).toHaveLength(4);

        for (const item of body.data) {
            // the adapter adds the relation's primary key to hydrate it
            expect(Object.keys(item.realm).sort()).toEqual(['id', 'name']);
            expect(['master', 'tenant']).toContain(item.realm.name);
        }
    });

    // Known adapter bug: joined take/skip paging needs the sort column
    // selected (https://github.com/tada5hi/rapiq/issues/1038). Turn this
    // into a plain `it` once that is fixed.
    it.fails('should sort by a column outside the fieldset while including a relation', async () => {
        const { status, body } = await get('?include=realm&sort=-age');

        expect(status).toBe(200);
        expect(body.data.map((item: User) => item.name)).toEqual(['bob', 'admin', 'carol', 'alice']);
    });

    it('should decode a query encoded by the codec', async () => {
        const search = codec.encode(defineQuery<User>({ filters: { name: 'alice' } }));

        const { status, body } = await get(`?${search}`);

        expect(status).toBe(200);
        expect(body.data.map((item: User) => item.name)).toEqual(['alice']);
    });

    it('should reject a page limit above the maximum', async () => {
        const { status, body } = await get('?page[limit]=100');

        expect(status).toBe(400);
        expect(body.errors).toMatchObject([{
            code: 'limitExceeded',
            status: '400',
            source: { parameter: 'page' },
        }]);
    });

    it('should reject a filter on a key that is not allowed', async () => {
        const { status, body } = await get('?filter[email]=x');

        expect(status).toBe(400);
        expect(body.errors).toMatchObject([{
            code: 'keyNotAllowed',
            status: '400',
            source: { parameter: 'filter' },
        }]);
    });

    it('should reject an operand the column cannot hold', async () => {
        // realm ids are uuids: the adapter refuses the operand
        const { status, body } = await get('?filter[realm.id]=abc');

        expect(status).toBe(400);
        expect(body.errors).toMatchObject([{ code: 'keyValueInvalid', status: '400' }]);
    });

    it('should reject an unknown codec stamp', async () => {
        const { status, body } = await get('?codec=unknown');

        expect(status).toBe(400);
        expect(body.errors).toMatchObject([{ code: 'codecUnresolvable', status: '400' }]);
    });

    it('should keep unknown routes a 404', async () => {
        const response = await fetch(`${baseURL}/unknown`);

        expect(response.status).toBe(404);
    });
});
