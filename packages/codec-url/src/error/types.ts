/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/**
 * One issue, as this codec renders it for a response body.
 *
 * The members follow the JSON:API error object rapiq's query vocabulary is
 * modelled on, so the output drops straight into an `errors` array, but the
 * shape is this package's: `source.parameter` names the URI query parameter
 * the issue came from, which is a fact only the transport holds.
 */
export type FormattedIssue = {
    status?: string,
    code: string,
    detail: string,
    /**
     * Absent for an issue no single parameter owns.
     */
    source?: {
        parameter: string,
    },
    meta?: {
        /**
         * Canonical position inside the parameter, dotted.
         */
        path?: string,
    },
};

export type FormatIssuesOptions = {
    /**
     * HTTP status to stamp on every error, e.g. `'400'`.
     */
    status?: string,
};

/**
 * @deprecated use {@link FormattedIssue}. Removed in 3.0.
 */
export type FormattedError = FormattedIssue;

/**
 * @deprecated use {@link FormatIssuesOptions}. Removed in 3.0.
 */
export type FormatErrorsOptions = FormatIssuesOptions;
