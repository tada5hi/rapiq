/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Column,
    Entity,
    PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * A 64-bit integer column, hydrated as a string by every driver.
 * Specs build their own data source with `entities: [Ledger]`.
 */
@Entity()
export class Ledger {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'bigint' })
    seq!: string;

    @Column({ type: 'varchar', length: 32 })
    name!: string;
}
