/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    BuildError,
    ErrorCode,
    ErrorMessage,
    Parameter,
    ParseError,
    SchemaRegistry,
    buildIssue,
    defineSchema,
} from '@rapiq/core';
import type { IssueInput } from '@rapiq/core';
import { defineIssueGroup } from '@ebec/core';
import type { IssueItem } from '@ebec/core';
import {
    CODEC_PARAMETER,
    URLParameter,
    createURLCodec,
    formatClientErrors,
    formatErrors,
} from '../../src';

const issue = (overrides: Partial<IssueInput> = {}) : IssueItem => buildIssue({
    code: ErrorCode.KEY_NOT_ALLOWED,
    parameter: Parameter.FILTERS,
    path: ['items', 'secret'],
    message: ErrorMessage.keyNotPermitted('secret'),
    ...overrides,
});

describe('src/error/*.ts', () => {
    it('should render an issue against its wire parameter name', () => {
        expect(formatErrors([issue()])).toEqual([{
            code: ErrorCode.KEY_NOT_ALLOWED,
            detail: ErrorMessage.keyNotPermitted('secret'),
            source: { parameter: URLParameter.FILTERS },
            meta: { path: 'items.secret' },
        }]);
    });

    it('should map every canonical parameter', () => {
        const parameters = [
            Parameter.FIELDS,
            Parameter.FILTERS,
            Parameter.PAGINATION,
            Parameter.RELATIONS,
            Parameter.SORTS,
            Parameter.SORT,
            Parameter.GROUPS,
            Parameter.AGGREGATES,
        ];

        expect(formatErrors(parameters.map((parameter) => issue({ parameter })))
            .map((error) => error.source?.parameter)).toEqual([
            URLParameter.FIELDS,
            URLParameter.FILTERS,
            URLParameter.PAGINATION,
            URLParameter.RELATIONS,
            URLParameter.SORT,
            URLParameter.SORT,
            'group',
            'aggregate',
        ]);
    });

    it('should render the leaves of a nested trace, not the groups', () => {
        const leaf = issue({ path: ['items', 'title'] });

        // a group says nothing the leaves below it do not, and every leaf
        // already knows its absolute position
        expect(formatErrors([defineIssueGroup({
            parameter: Parameter.FILTERS,
            path: ['items'],
            message: 'The relation items is not permitted.',
            issues: [leaf],
        })])).toEqual([{
            code: ErrorCode.KEY_NOT_ALLOWED,
            detail: ErrorMessage.keyNotPermitted('secret'),
            source: { parameter: URLParameter.FILTERS },
            meta: { path: 'items.title' },
        }]);
    });

    it('should stamp a status when given one', () => {
        expect(formatErrors([issue()], { status: '400' })[0]?.status).toBe('400');
    });

    it('should omit the path of a parameter-level issue', () => {
        expect(formatErrors([issue({ path: [] })])[0]?.meta).toBeUndefined();
    });

    it('should render what a decode raised', () => {
        const registry = new SchemaRegistry();

        registry.add(defineSchema({
            name: 'user',
            throwOnFailure: true,
            filters: { allowed: ['id'] },
        }));

        const codec = createURLCodec(registry);

        let error : ParseError | undefined;

        try {
            codec.decode('filter[secret]=x', { schema: 'user' });
        } catch (e) {
            error = e as ParseError;
        }

        expect(formatErrors(error?.issues ?? [], { status: '400' })).toEqual([{
            status: '400',
            code: ErrorCode.KEY_NOT_ALLOWED,
            detail: ErrorMessage.keyNotPermitted('secret'),
            source: { parameter: URLParameter.FILTERS },
            meta: { path: 'secret' },
        }]);
    });

    describe('formatClientErrors', () => {
        const raised = (fn: () => unknown) : unknown => {
            try {
                fn();
            } catch (e) {
                return e;
            }

            throw new Error('nothing was raised');
        };

        it('should render a parse error like formatErrors', () => {
            const error = ParseError.inputRejected([issue()]);

            expect(formatClientErrors(error, { status: '400' }))
                .toEqual(formatErrors(error.issues, { status: '400' }));
        });

        it('should render a parse error without a trace as one error', () => {
            const error = new ParseError({ message: 'Invalid input.', code: ErrorCode.INPUT_INVALID });

            expect(formatClientErrors(error)).toEqual([{
                code: ErrorCode.INPUT_INVALID,
                detail: 'Invalid input.',
            }]);
        });

        it('should render an operand an adapter refused', () => {
            // no source: the adapter does not say which parameter carried it
            expect(formatClientErrors(AdapterError.keyValueInvalid('realm.id'), { status: '400' })).toEqual([{
                status: '400',
                code: ErrorCode.KEY_VALUE_INVALID,
                detail: ErrorMessage.keyValueInvalid('realm.id'),
            }]);
        });

        it('should render an unknown codec stamp against the codec parameter', () => {
            const error = raised(() => createURLCodec().decode('codec=unknown'));

            expect(formatClientErrors(error)).toEqual([{
                code: ErrorCode.CODEC_UNRESOLVABLE,
                detail: (error as Error).message,
                source: { parameter: CODEC_PARAMETER },
            }]);
        });

        it('should leave server errors to the caller', () => {
            // the same code, raised for a query the server built
            expect(formatClientErrors(BuildError.keyValueInvalid('realm.id'))).toBeUndefined();
            expect(formatClientErrors(AdapterError.operatorUnsupported('regex'))).toBeUndefined();
            expect(formatClientErrors(new Error('database down'))).toBeUndefined();
            expect(formatClientErrors(undefined)).toBeUndefined();
        });
    });
});
