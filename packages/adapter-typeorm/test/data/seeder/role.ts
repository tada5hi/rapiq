/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { DataSource } from 'typeorm';
import { Role } from '../entity/role';

export async function createRoleSeed(dataSource: DataSource) : Promise<[Role, Role]> {
    const repository = dataSource.getRepository(Role);

    const entities = await repository.save([
        { name: 'admin', displayName: 'Administrator' },
        { name: 'moderator' },
    ]);

    return [entities[0]!, entities[1]!];
}
