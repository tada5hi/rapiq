/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import type { ParseQueryOptions, Query } from '@rapiq/core';
import { isParseError } from '@rapiq/core';

/**
 * The query entry points every dialect parser shares.
 */
export type Parser = {
    parse(input: Record<string, unknown>, options: ParseQueryOptions) : Query,
    parseAsync(input: Record<string, unknown>, options: ParseQueryOptions) : Promise<Query>,
};

/**
 * A thrown value as a failure message names it.
 */
export function describeThrow(error: unknown) : string {
    return Error.isError(error) ? `${error.constructor.name}: ${error.message}` : String(error);
}

/**
 * The synchronous parse of `data`, or `undefined` when the parser refuses
 * it with a parse error. Any other throw is a defect, not a refusal, and
 * is rethrown: swallowing it would loosen what the caller compares with.
 */
export function tryParse(
    parser: Parser,
    data: Record<string, unknown>,
    options: ParseQueryOptions,
) : Query | undefined {
    try {
        return parser.parse(data, options);
    } catch (error) {
        if (isParseError(error)) {
            return undefined;
        }

        throw error;
    }
}

/**
 * Both entry points of `parser` on the same input, each as a promise, so
 * a synchronous throw and an async rejection are caught alike.
 */
export function parseRuns(
    parser: Parser,
    data: Record<string, unknown>,
    options: ParseQueryOptions,
) : [string, () => Promise<Query>][] {
    return [
        ['parse', () => Promise.try(() => parser.parse(data, options))],
        ['parseAsync', () => parser.parseAsync(data, options)],
    ];
}
