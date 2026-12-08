/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Relation } from 'typeorm';
import {
    Column,
    Entity,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn,
    Unique,
} from 'typeorm';
import { User } from './user';

/**
 * Key-value table fixture (rapiq#917): `(name, value)` rows of a user,
 * partitioned by `kind`. The property names differ from the column
 * names (`valueType`/`value_type`, `userId`/`user_id`), so a filter
 * proves it maps properties to columns.
 */
@Unique(['kind', 'name', 'userId'])
@Entity()
export class UserAttribute {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 64 })
    kind!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({
        name: 'value_type', 
        type: 'varchar', 
        length: 64, 
    })
    valueType!: string;

    @Column({ type: 'text', nullable: true })
    value!: string | null;

    /**
     * A digest of the lowercased value a filter can compare exactly
     * (`filterColumn`), as an index-served stand-in for a long value.
     */
    @Column({
        name: 'value_hash',
        type: 'varchar',
        length: 64,
        nullable: true,
    })
    valueHash!: string | null;

    @Column({ name: 'user_id', type: 'int' })
    userId!: number;

    @ManyToOne(() => User, (user: User) => user.attributes, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'user_id' })
    user!: Relation<User>;
}
