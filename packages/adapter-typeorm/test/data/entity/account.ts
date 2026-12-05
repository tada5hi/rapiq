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
    ChildEntity,
    Column,
    DeleteDateColumn,
    Entity,
    JoinColumn,
    ManyToOne,
    PrimaryColumn,
    PrimaryGeneratedColumn,
    TableInheritance,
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
    id!: number;

    @Column({
        name: 'account_code',
        type: 'varchar',
        length: 32,
        unique: true,
    })
    code!: string;

    @Column({ type: 'varchar', length: 64 })
    label!: string;
}

@Unique(['accountCode', 'name'])
@Entity()
export class AccountSetting {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({
        name: 'account_code',
        type: 'varchar',
        length: 32,
    })
    accountCode!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({ type: 'text', nullable: true })
    value!: string | null;

    @DeleteDateColumn({ name: 'deleted_at', nullable: true })
    deletedAt!: Date | null;
}

@Entity()
export class AccountFlag {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({ type: 'text', nullable: true })
    value!: string | null;

    @ManyToOne(() => Account)
    @JoinColumn({ name: 'account_id' })
    account!: Account;
}

@Entity()
export class AccountSecret {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({
        name: 'account_code',
        type: 'varchar',
        length: 32,
    })
    accountCode!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({
        type: 'text', 
        nullable: true, 
        select: false, 
    })
    value!: string | null;

    @Column({
        type: 'varchar', 
        length: 32, 
        nullable: true, 
    })
    scope!: string | null;
}

/**
 * Single-table-inheritance key-value fixture: `AccountPublicEntry` and
 * `AccountPrivateEntry` share the `account_entry` table, told apart by
 * `type`. A key-value table targeting one child must never see the
 * rows of its sibling.
 */
@TableInheritance({
    column: {
        name: 'type',
        type: 'varchar',
        length: 32,
    },
})
@Entity()
export class AccountEntry {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({
        name: 'account_code',
        type: 'varchar',
        length: 32,
    })
    accountCode!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({ type: 'text', nullable: true })
    value!: string | null;
}

@ChildEntity('public')
export class AccountPublicEntry extends AccountEntry {}

@ChildEntity('private')
export class AccountPrivateEntry extends AccountEntry {}

/**
 * A parent whose key-value parent key is a `select: false` column:
 * an alias-wide selection leaves `code` out.
 */
@Entity()
export class Vault {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({
        name: 'vault_code',
        type: 'varchar',
        length: 32,
        unique: true,
        select: false,
    })
    code!: string;

    @Column({ type: 'varchar', length: 64 })
    label!: string;
}

/**
 * A root reaching a `Vault` through a relation: the relation's
 * alias-wide selection leaves the vault's `code` out too. Its own
 * `code` is a visible column of the same name.
 */
@Entity()
export class VaultKey {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 64 })
    label!: string;

    @Column({
        type: 'varchar',
        length: 32,
        nullable: true,
    })
    code!: string | null;

    @Column({ type: 'int', nullable: true })
    vault_id!: number | null;

    @ManyToOne(() => Vault, { nullable: true })
    @JoinColumn({ name: 'vault_id' })
    vault!: Vault | null;
}

export class BadgeIdentity {
    @PrimaryColumn({ type: 'varchar', length: 32 })
    id!: string;
}

/**
 * A root whose single primary column sits inside an embedded
 * (`identity.id`): an inferred parent key is refused like an explicit
 * embedded one.
 */
@Entity()
export class Badge {
    @Column(() => BadgeIdentity)
    identity!: BadgeIdentity;

    @Column({ type: 'varchar', length: 64 })
    label!: string;
}
