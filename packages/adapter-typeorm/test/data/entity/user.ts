/*
 * Copyright (c) 2025-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Column,
    Entity,
    Index,
    JoinColumn,
    ManyToOne,
    OneToMany,
    PrimaryGeneratedColumn,
    Unique,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { Profile } from './profile';
import { Realm } from './realm';
import { Role } from './role';
import { UserAttribute } from './user-attribute';

@Index(['realm_id', 'email'])
@Unique(['first_name', 'last_name'])
@Entity()
export class User {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column()
    age!: number;

    @Column({ nullable: true })
    address! : string;

    @Column({
        name: 'nick_name', 
        nullable: true, 
        type: 'varchar', 
    })
    nickName!: string | null;

    @Column()
    first_name!: string;

    @Column()
    last_name!: string;

    @Column()
    email!: string;

    @Column({
        nullable: true,
        type: Date,
    })
    created_at!: Date | null;

    @Column({
        nullable: true,
        type: 'date',
    })
    birth_date!: string | null;

    @Column({
        nullable: true,
        type: 'uuid',
    })
    external_id!: string | null;

    @Column(() => Profile)
    profile!: Profile;

    @Column({ nullable: true })
    role_id!: number | null;

    @ManyToOne(() => Role, (role: Role) => role.id, { nullable: true })
    @JoinColumn({ name: 'role_id' })
    role!: Role;

    @Column({ nullable: true })
    realm_id!: number;

    @ManyToOne(() => Realm, (role: Realm) => role.id, { nullable: true })
    @JoinColumn({ name: 'realm_id' })
    realm!: Realm;

    @OneToMany(() => UserAttribute, (attribute: UserAttribute) => attribute.user)
    attributes!: Relation<UserAttribute[]>;
}
