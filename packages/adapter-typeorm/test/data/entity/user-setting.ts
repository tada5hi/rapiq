/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file --
 * one side table, indexed three ways, for the served-key index checks
 * (rapiq#1085); metadata only, never synchronized.
 */

import {
    Column,
    Entity,
    Index,
    PrimaryGeneratedColumn,
} from 'typeorm';

/** A side table indexed for a filter on a stored value: `(kind, name, value)`. */
@Index(['kind', 'name', 'value'])
@Entity()
export class UserSetting {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 64 })
    kind!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({
        type: 'varchar', 
        length: 255, 
        nullable: true, 
    })
    value!: string | null;

    @Column({ type: 'int' })
    userId!: number;
}

/** Indexed for other rows only (`where`). */
@Index(['kind', 'name', 'valueHash'])
@Entity()
export class HashedUserSetting {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 64 })
    kind!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({ type: 'text', nullable: true })
    value!: string | null;

    @Column({
        type: 'varchar',
        length: 64,
        nullable: true,
    })
    valueHash!: string | null;

    @Column({ type: 'int' })
    userId!: number;
}

@Index(['kind', 'name', 'value'], { where: "kind = 'public'" })
@Entity()
export class PartialUserSetting {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 64 })
    kind!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({
        type: 'varchar', 
        length: 255, 
        nullable: true, 
    })
    value!: string | null;

    @Column({ type: 'int' })
    userId!: number;
}

/** An index naming `name` twice, without `value`. */
@Index(['kind', 'name', 'name'])
@Entity()
export class DuplicateUserSetting {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 64 })
    kind!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({
        type: 'varchar', 
        length: 255, 
        nullable: true, 
    })
    value!: string | null;

    @Column({ type: 'int' })
    userId!: number;
}
