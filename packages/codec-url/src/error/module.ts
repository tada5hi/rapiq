/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { arrayToPath } from 'pathtrace';
import { flattenIssueItems } from '@ebec/core';
import type { Issue } from '@ebec/core';
import { extractIssueParameter } from '@rapiq/core';
import { PARAMETER_WIRE_NAMES } from './constants';
import type { FormatIssuesOptions, FormattedError } from './types';

/**
 * Render the issue trace a rapiq error carries as this codec's response
 * errors.
 *
 * A trace is a tree: what a group stands for is already said by the leaves
 * below it, so only those are rendered: one error per rejected key, each at
 * the absolute position merging gave it.
 *
 * A rapiq error carries a trace exactly when the client caused it (a parse
 * failure, an operand the column cannot hold, an unknown codec stamp), so an
 * error with issues is answered with a 400 and every other error rethrown:
 *
 * ```ts
 * try {
 *     codec.decode(request.query, { schema: 'user' });
 * } catch (e) {
 *     if (!isBaseError(e) || e.issues.length === 0) throw e;
 *     response.status(400).json({ errors: formatIssues(e.issues, { status: '400' }) });
 * }
 * ```
 */
export function formatIssues(
    input: readonly Issue[],
    options: FormatIssuesOptions = {},
) : FormattedError[] {
    const output : FormattedError[] = [];

    for (const issue of flattenIssueItems([...input])) {
        const error : FormattedError = {
            code: issue.code,
            detail: issue.message,
        };

        const parameter = extractIssueParameter(issue);

        if (parameter) {
            error.source = { parameter: PARAMETER_WIRE_NAMES[parameter] ?? parameter };
        }

        if (options.status) {
            error.status = options.status;
        }

        if (issue.path.length > 0) {
            error.meta = { path: arrayToPath(issue.path) };
        }

        output.push(error);
    }

    return output;
}

/**
 * @deprecated use {@link formatIssues}: it formats an issue trace, not errors.
 * Removed in 3.0.
 */
export const formatErrors = formatIssues;
