/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file --
 * Key-value tables of a single-table-inheritance hierarchy: a person
 * owns settings, its child entity `Lead` owns scores of its own, and a
 * deal reaches both through relations.
 */

import type { Relation } from 'typeorm';
import {
    ChildEntity,
    Column,
    Entity,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn,
    TableInheritance,
} from 'typeorm';

@TableInheritance({
    column: {
        name: 'kind',
        type: 'varchar',
        length: 32,
    },
})
@Entity()
export class Person {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 64 })
    name!: string;
}

@ChildEntity('lead')
export class Lead extends Person {
    @Column({
        type: 'varchar', 
        length: 64, 
        nullable: true, 
    })
    company!: string | null;
}

/**
 * Rows of a person, owned through the many-to-one relation to the
 * parent entity: they serve a lead too.
 */
@Entity()
export class PersonSetting {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({ type: 'text', nullable: true })
    value!: string | null;

    @Column({ name: 'person_id', type: 'int' })
    personId!: number;

    @ManyToOne(() => Person, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'person_id' })
    person!: Relation<Person>;
}

/**
 * Rows of a lead only: they never serve a plain person.
 */
@Entity()
export class LeadScore {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({ type: 'text', nullable: true })
    value!: string | null;

    @Column({ name: 'lead_id', type: 'int' })
    leadId!: number;

    @ManyToOne(() => Lead, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'lead_id' })
    lead!: Relation<Lead>;
}

@Entity()
export class Deal {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column({ type: 'varchar', length: 64 })
    title!: string;

    @Column({ type: 'int', nullable: true })
    person_id!: number | null;

    @ManyToOne(() => Person, { nullable: true })
    @JoinColumn({ name: 'person_id' })
    person!: Relation<Person> | null;

    @Column({ type: 'int', nullable: true })
    lead_id!: number | null;

    @ManyToOne(() => Lead, { nullable: true })
    @JoinColumn({ name: 'lead_id' })
    lead!: Relation<Lead> | null;
}
