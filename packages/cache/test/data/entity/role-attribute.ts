/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Column,
    Entity,
    JoinColumn,
    ManyToOne,
    PrimaryColumn,
} from 'typeorm';
import { RoleEntity } from './role';

/**
 * A key-value table of the role, whose schema leads an index with
 * `realmId`: the parent's scoped tags need its row loaded.
 */
@Entity({ name: 'role_attribute' })
export class RoleAttributeEntity {
    @PrimaryColumn({ type: 'varchar' })
    id!: string;

    @Column({ type: 'varchar' })
    name!: string;

    @Column({ type: 'varchar', nullable: true })
    value!: string | null;

    @Column({ name: 'role_id', type: 'varchar' })
    roleId!: string;

    @ManyToOne(() => RoleEntity, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'role_id' })
    role!: RoleEntity;
}
