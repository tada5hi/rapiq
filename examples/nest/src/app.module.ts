/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RapiqExceptionFilter } from './rapiq/error.filter.ts';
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
    providers: [
        { provide: APP_FILTER, useClass: RapiqExceptionFilter },
    ],
})
export class AppModule {}
