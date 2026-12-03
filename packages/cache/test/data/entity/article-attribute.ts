/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Column,
    Entity,
    JoinColumn,
    ManyToOne,
    PrimaryColumn,
} from 'typeorm';
import { ArticleEntity } from './article';

/**
 * A key-value table of the article: one `(name, value)` row per served
 * field, owned through `articleId`. Untracked itself: a write to it is an
 * update of its article.
 */
@Entity({ name: 'article_attribute' })
export class ArticleAttributeEntity {
    @PrimaryColumn({ type: 'varchar' })
    id!: string;

    @Column({ type: 'varchar' })
    name!: string;

    @Column({ type: 'varchar', nullable: true })
    value!: string | null;

    @Column({ name: 'article_id', type: 'varchar' })
    articleId!: string;

    @ManyToOne(() => ArticleEntity, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'article_id' })
    article!: ArticleEntity;
}
