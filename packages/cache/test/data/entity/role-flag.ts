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
 * A key-value table of the role reaching its parent through the
 * relation only: `role_id` has no scalar property, so a write names its
 * parent as the relation object (`{ role: { id } }`).
 */
@Entity({ name: 'role_flag' })
export class RoleFlagEntity {
    @PrimaryColumn({ type: 'varchar' })
    id!: string;

    @Column({ type: 'varchar' })
    name!: string;

    @Column({ type: 'varchar', nullable: true })
    value!: string | null;

    @ManyToOne(() => RoleEntity, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'role_id' })
    role!: RoleEntity;
}
