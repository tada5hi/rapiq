/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/**
 * Escape a possibly schema-qualified table name (`public.user_attributes`)
 * segment by segment, so the dot stays a qualifier instead of becoming
 * part of one quoted identifier.
 */
export function escapeTableName(name: string, escape: (input: string) => string) : string {
    return name
        .split('.')
        .map((segment) => escape(segment))
        .join('.');
}
