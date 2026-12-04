/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { flattenIssueItems } from '@ebec/core';
import type { IParser, ParseQueryOptions, Query } from '@rapiq/core';
import { isParseError } from '@rapiq/core';

export type QueryParser = IParser<Record<string, unknown>, Query, ParseQueryOptions>;

/**
 * What one parse ends in: the parsed query, or the sorted issue codes of
 * the parse error it was refused with. Any other throw is a defect, never
 * a refusal, and fails the test.
 */
export type Outcome = { query: Query } | { codes: string[] };

export type Run = { label: string, outcome: Outcome };

async function classify(label: string, run: () => Query | Promise<Query>) : Promise<Outcome> {
    try {
        return { query: await run() };
    } catch (error) {
        if (!isParseError(error)) {
            throw new Error(`${label} threw ${String(error)}`, { cause: error });
        }

        return { codes: flattenIssueItems([...error.issues]).map((issue) => issue.code).sort() };
    }
}

/** `data` parsed through `parse` and through `parseAsync`, each classified. */
export async function parseBothWays(
    name: string,
    parser: QueryParser,
    data: Record<string, unknown>,
    options: ParseQueryOptions,
) : Promise<[Run, Run]> {
    const label = (method: string) => `${name}.${method} ${JSON.stringify(data)}`;

    return [
        { label: label('parse'), outcome: await classify(label('parse'), () => parser.parse(data, options)) },
        { label: label('parseAsync'), outcome: await classify(label('parseAsync'), () => parser.parseAsync(data, options)) },
    ];
}

export function queryOf(outcome: Outcome) : Query | undefined {
    return 'query' in outcome ? outcome.query : undefined;
}
