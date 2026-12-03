/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Column,
    Entity,
    PrimaryColumn,
} from 'typeorm';

/**
 * A key-value table of the article whose owner is a plain column, with
 * no `@ManyToOne`: the subscriber learns the parent from the descriptor.
 */
@Entity({ name: 'article_label' })
export class ArticleLabelEntity {
    @PrimaryColumn({ type: 'varchar' })
    id!: string;

    @Column({ type: 'varchar' })
    name!: string;

    @Column({ type: 'varchar', nullable: true })
    value!: string | null;

    @Column({ name: 'article_id', type: 'varchar' })
    articleId!: string;
}
