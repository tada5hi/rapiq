/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Realm } from './users/realm.entity.ts';
import { User } from './users/user.entity.ts';
import { UsersModule } from './users/users.module.ts';

@Module({
    imports: [
        TypeOrmModule.forRoot({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: [Realm, User],
            synchronize: true,
        }),
        UsersModule,
    ],
})
export class AppModule {}
