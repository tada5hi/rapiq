/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { Realm } from './realm.entity.ts';
import { User } from './user.entity.ts';

/**
 * Fills the in-memory database with the recipes' realm/user example.
 */
@Injectable()
export class UsersSeeder implements OnApplicationBootstrap {
    constructor(
        @InjectDataSource()
        private readonly dataSource: DataSource,
    ) {}

    async onApplicationBootstrap() : Promise<void> {
        const realms = this.dataSource.getRepository(Realm);
        const master = await realms.save(realms.create({ name: 'master' }));
        const tenant = await realms.save(realms.create({ name: 'tenant' }));

        const users = this.dataSource.getRepository(User);

        await users.save([
            users.create({
                name: 'admin', 
                email: 'admin@example.com', 
                age: 30, 
                realm: master,
            }),
            users.create({
                name: 'alice', 
                email: 'alice@example.com', 
                age: 17, 
                realm: tenant,
            }),
            users.create({
                name: 'bob', 
                email: 'bob@example.com', 
                age: 42, 
                realm: tenant,
            }),
            users.create({
                name: 'carol', 
                email: 'carol@example.com', 
                age: 25, 
                realm: master,
            }),
        ]);
    }
}
