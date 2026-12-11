/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

export type ProviderOptions = {
    /**
     * Whether the connector accepts `mode: 'insensitive'` on string
     * filters. The rapiq case contract (eq/ne/in/nin and the anchored
     * operators compare case-insensitively by default) is expressed
     * with that flag where it exists.
     *
     * Connectors whose default collation already compares
     * case-insensitively (mysql, sqlserver) set this to `false`:
     * exactly like the identity `caseFold` of the `@rapiq/adapter-sql`
     * mysql/mssql dialects.
     */
    caseInsensitiveMode: boolean,

    /**
     * Escape a literal anchored operand for the connector's pattern language.
     * Does not add anchors: Prisma adds them for contains/startsWith/endsWith.
     * Omit to refuse operands carrying SQL or regex pattern characters.
     */
    escapeMatch?: (input: string) => string,

    /**
     * Whether the connector orders a `Json` field declared with the
     * native type `@db.Json`. `false` on postgres, whose `json` (unlike
     * the default `jsonb`) has no ordering operator: an ordering filter
     * on one is refused (`filters:comparison`, a 400). Omit to leave
     * ordering to the database (mysql's native JSON orders).
     */
    jsonNativeOrdering?: boolean,
};
