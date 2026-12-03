/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file --
 * the key-value table and its parent are one fixture.
 */

import {
    Column,
    DeleteDateColumn,
    Entity,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn,
    Unique,
} from 'typeorm';

/**
 * Key-value table fixture (rapiq#917) correlating on a parent key
 * that is neither the primary column nor named like its column:
 * `Account.code` is stored as `account_code`. Not part of the shared
 * entity list in `../factory.ts`; specs build their own data source.
 * `AccountSetting` is soft-deletable: a deleted row counts as absent.
 * `AccountFlag` reaches its parent through a relation only (no own
 * foreign key column property), which a key-value table refuses.
 * `AccountSecret` hides its value column (`select: false`) and scopes
 * its rows by a nullable column.
 */
@Entity()
export class Account {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({
        name: 'account_code',
        type: 'varchar',
        length: 32,
        unique: true,
    })
    code: string;

    @Column({ type: 'varchar', length: 64 })
    label: string;
}

@Unique(['accountCode', 'name'])
@Entity()
export class AccountSetting {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({
        name: 'account_code',
        type: 'varchar',
        length: 32,
    })
    accountCode: string;

    @Column({ type: 'varchar', length: 128 })
    name: string;

    @Column({ type: 'text', nullable: true })
    value: string | null;

    @DeleteDateColumn({ name: 'deleted_at', nullable: true })
    deletedAt: Date | null;
}

@Entity()
export class AccountFlag {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({ type: 'varchar', length: 128 })
    name: string;

    @Column({ type: 'text', nullable: true })
    value: string | null;

    @ManyToOne(() => Account)
    @JoinColumn({ name: 'account_id' })
    account: Account;
}

@Entity()
export class AccountSecret {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({
        name: 'account_code',
        type: 'varchar',
        length: 32,
    })
    accountCode: string;

    @Column({ type: 'varchar', length: 128 })
    name: string;

    @Column({
        type: 'text', 
        nullable: true, 
        select: false, 
    })
    value: string | null;

    @Column({
        type: 'varchar', 
        length: 32, 
        nullable: true, 
    })
    scope: string | null;
}
