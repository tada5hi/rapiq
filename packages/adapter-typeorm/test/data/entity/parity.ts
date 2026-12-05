/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file --
 * The tables of the key resolver parity data of @rapiq/adapter-memory
 * (test/data/key-resolver-parity.ts), property names as in the data:
 * realms hold users, users hold items, settings and attributes.
 */

import type { Relation } from 'typeorm';
import {
    Column,
    Entity,
    JoinColumn,
    ManyToOne,
    OneToMany,
    PrimaryColumn,
} from 'typeorm';

@Entity({ name: 'parity_realms' })
export class ParityRealm {
    @PrimaryColumn({ type: 'int' })
    id!: number;

    @Column({ type: 'varchar', length: 64 })
    name!: string;

    @OneToMany(() => ParityUser, (user: ParityUser) => user.realm)
    users!: Relation<ParityUser[]>;
}

@Entity({ name: 'parity_users' })
export class ParityUser {
    @PrimaryColumn({ type: 'int' })
    id!: number;

    @Column({ type: 'varchar', length: 128 })
    email!: string;

    @Column({ type: 'int', nullable: true })
    realm_id!: number | null;

    @ManyToOne(() => ParityRealm, (realm: ParityRealm) => realm.users, { nullable: true })
    @JoinColumn({ name: 'realm_id' })
    realm!: Relation<ParityRealm> | null;

    @OneToMany(() => ParityItem, (item: ParityItem) => item.user)
    items!: Relation<ParityItem[]>;
}

@Entity({ name: 'parity_items' })
export class ParityItem {
    @PrimaryColumn({ type: 'int' })
    id!: number;

    @Column({ type: 'varchar', length: 64 })
    title!: string;

    @Column({ type: 'int' })
    user_id!: number;

    @ManyToOne(() => ParityUser, (user: ParityUser) => user.items)
    @JoinColumn({ name: 'user_id' })
    user!: Relation<ParityUser>;
}

/**
 * The settings rows of a user: `kind` partitions them, the resolver
 * serves `setting` rows only.
 */
@Entity({ name: 'parity_user_settings' })
export class ParityUserSetting {
    @PrimaryColumn({ type: 'int' })
    id!: number;

    @Column({ type: 'int' })
    user_id!: number;

    @Column({ type: 'varchar', length: 64 })
    kind!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({ type: 'text', nullable: true })
    value!: string | null;

    @ManyToOne(() => ParityUser, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'user_id' })
    user!: Relation<ParityUser>;
}

/**
 * The attribute rows of a user, served below the prefix `attributes`.
 */
@Entity({ name: 'parity_user_attributes' })
export class ParityUserAttribute {
    @PrimaryColumn({ type: 'int' })
    id!: number;

    @Column({ type: 'int' })
    user_id!: number;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({ type: 'text', nullable: true })
    value!: string | null;

    @ManyToOne(() => ParityUser, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'user_id' })
    user!: Relation<ParityUser>;
}
