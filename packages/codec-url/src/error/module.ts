/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { arrayToPath } from 'pathtrace';
import { flattenIssueItems } from '@ebec/core';
import type { Issue } from '@ebec/core';
import {
    ErrorCode,
    extractIssueParameter,
    isAdapterError,
    isBaseError,
    isParseError,
} from '@rapiq/core';
import { CODEC_PARAMETER } from '../constants';
import { PARAMETER_WIRE_NAMES } from './constants';
import type { FormatErrorsOptions, FormattedError } from './types';

/**
 * Normalize the trace an error carries into this codec's response format.
 *
 * A trace is a tree: what a group stands for is already said by the leaves
 * below it, so only those are rendered: one error per rejected key, each at
 * the absolute position merging gave it.
 *
 * ```ts
 * try {
 *     codec.decode(request.query, { schema: 'user' });
 * } catch (e) {
 *     response.status(400).json({ errors: formatErrors(e.issues, { status: '400' }) });
 * }
 * ```
 */
export function formatErrors(
    input: readonly Issue[],
    options: FormatErrorsOptions = {},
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
 * Format an error the client caused into this codec's response format, or
 * return `undefined` for any other error, which the caller rethrows as a
 * server fault.
 *
 * Client errors are a `ParseError` (the request breaks the contract), an
 * adapter's `KEY_VALUE_INVALID` (an operand the column cannot hold) and an
 * unknown codec stamp. The build layer's `KEY_VALUE_INVALID` is not one: it
 * is raised for a query the server built.
 *
 * ```ts
 * try {
 *     const query = codec.decode(request.query, { schema: 'user' });
 *     adapter.execute(query);
 * } catch (e) {
 *     const errors = formatClientErrors(e, { status: '400' });
 *     if (!errors) throw e;
 *     response.status(400).json({ errors });
 * }
 * ```
 */
export function formatClientErrors(
    input: unknown,
    options: FormatErrorsOptions = {},
) : FormattedError[] | undefined {
    if (isParseError(input)) {
        return formatErrors(input.issues, options);
    }

    let error : FormattedError | undefined;

    if (isAdapterError(input) && input.code === ErrorCode.KEY_VALUE_INVALID) {
        error = { code: input.code, detail: input.message };
    } else if (isBaseError(input) && input.code === ErrorCode.CODEC_UNRESOLVABLE) {
        error = {
            code: input.code,
            detail: input.message,
            source: { parameter: CODEC_PARAMETER },
        };
    }

    if (!error) {
        return undefined;
    }

    if (options.status) {
        error.status = options.status;
    }

    return [error];
}
