/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file --
 * Key-value tables of joined relations (rapiq#1040): a ticket hangs off
 * a member, a member off a team, and the member's (name, value) rows
 * live in side tables the members own.
 */

import type { Relation } from 'typeorm';
import {
    Column,
    Entity,
    JoinColumn,
    ManyToOne,
    OneToMany,
    PrimaryGeneratedColumn,
} from 'typeorm';

@Entity()
export class Team {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 64 })
    name!: string;

    @OneToMany(() => Member, (member: Member) => member.team)
    members!: Relation<Member[]>;
}

@Entity()
export class Member {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 64 })
    name!: string;

    @Column({
        type: 'varchar',
        length: 32,
        unique: true,
    })
    code!: string;

    @Column({ type: 'int', nullable: true })
    team_id!: number | null;

    @ManyToOne(() => Team, (team: Team) => team.members, { nullable: true })
    @JoinColumn({ name: 'team_id' })
    team!: Relation<Team> | null;
}

/**
 * Rows of a member: the owner is inferred from the many-to-one relation
 * whose join column is the foreign key.
 */
@Entity()
export class MemberSetting {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({ type: 'text', nullable: true })
    value!: string | null;

    @Column({ name: 'member_id', type: 'int' })
    memberId!: number;

    @ManyToOne(() => Member, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'member_id' })
    member!: Relation<Member>;
}

/**
 * Rows of a member keyed by its `code`, without a relation: the owner
 * must be named explicitly (`parent`).
 */
@Entity()
export class MemberFlag {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({ type: 'text', nullable: true })
    value!: string | null;

    @Column({
        name: 'member_code',
        type: 'varchar',
        length: 32,
    })
    memberCode!: string;
}

@Entity()
export class Ticket {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 64 })
    title!: string;

    @Column({ type: 'int', nullable: true })
    member_id!: number | null;

    @ManyToOne(() => Member, { nullable: true })
    @JoinColumn({ name: 'member_id' })
    member!: Relation<Member> | null;
}

/**
 * Rows of a ticket without a relation and without `parent`: the table
 * stays owned by whatever root it is used on.
 */
@Entity()
export class TicketNote {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({ type: 'text', nullable: true })
    value!: string | null;

    @Column({ name: 'ticket_id', type: 'int' })
    ticketId!: number;
}
