/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { Controller, Get } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import type { IQuery } from '@rapiq/core';
import { TypeormAdapter } from '@rapiq/adapter-typeorm';
import { RapiqQuery } from '../rapiq/query.decorator.ts';
import { User } from './user.entity.ts';

const adapterConfig = { relations: { joinAndSelect: true } };

@Controller('users')
export class UsersController {
    constructor(
        @InjectRepository(User)
        private readonly repository: Repository<User>,
    ) {}

    @Get()
    async getMany(@RapiqQuery('user') query: IQuery) {
        const queryBuilder = this.repository.createQueryBuilder('user');

        // adapter & builder are per-request; the config object is shared
        const adapter = new TypeormAdapter({ ...adapterConfig, queryBuilder });
        const { pagination } = adapter.execute(query);

        const [data, total] = await queryBuilder.getManyAndCount();

        return {
            data,
            meta: {
                total, 
                limit: pagination.limit, 
                offset: pagination.offset, 
            },
        };
    }
}
