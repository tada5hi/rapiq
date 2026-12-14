/*
 * Copyright (c) 2021-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    PaginationParseError,
    defineSchema,
} from '@rapiq/core';
import type { IPagination } from '@rapiq/core';
import { SimplePaginationParser } from '../../../src';
import { expectRejected } from '../../data';

class PaginationSimpleInterpreter {
    interpret(input: IPagination): { limit?: number; offset?: number } {
        const output : {
            limit?: number,
            offset?: number
        } = {};

        if (typeof input.limit !== 'undefined') {
            output.limit = input.limit;
        }

        if (typeof input.offset !== 'undefined') {
            output.offset = input.offset;
        }

        return output;
    }
}
describe('src/pagination/index.ts', () => {
    let parser : SimplePaginationParser;
    let interpreter: PaginationSimpleInterpreter;

    beforeAll(() => {
        parser = new SimplePaginationParser();
        interpreter = new PaginationSimpleInterpreter();
    });

    it('should parse with no schema & invalid value', async () => {
        const output = await parser.parse(undefined);

        expect(interpreter.interpret(output)).toEqual({});
    });

    it('should parse pagination', async () => {
        const schema = defineSchema({ pagination: { maxLimit: 50 } });
        let output = await parser.parse(undefined, { schema });

        expect(interpreter.interpret(output)).toEqual({ offset: 0, limit: 50 });

        output = await parser.parse({ limit: 100 }, { schema });
        expect(interpreter.interpret(output)).toEqual({ offset: 0, limit: 50 });

        output = await parser.parse({ limit: 50 }, { schema });
        expect(interpreter.interpret(output)).toEqual({ offset: 0, limit: 50 });

        output = await parser.parse({ offset: 20, limit: 20 }, { schema });
        expect(interpreter.interpret(output)).toEqual({ offset: 20, limit: 20 });
    });

    it('should throw on exceeded limit', async () => {
        const schema = defineSchema({
            pagination: {
                throwOnFailure: true,
                maxLimit: 50,
            },
        });

        const error = PaginationParseError.limitExceeded(50);

        expect(error.code).toBe(ErrorCode.LIMIT_EXCEEDED);

        expectRejected(() => parser.parse({ limit: 100 }, { schema }), error);
    });

    it('should not throw on missing limit', async () => {
        const schema = defineSchema({
            pagination: {
                throwOnFailure: true,
                maxLimit: 50,
            },
        });

        // no client limit exceeded anything — default to maxLimit instead
        const output = parser.parse({}, { schema });

        expect(interpreter.interpret(output)).toEqual({ offset: 0, limit: 50 });
    });

    it('should throw on invalid input', async () => {
        const schema = defineSchema({ pagination: { throwOnFailure: true } });

        const error = PaginationParseError.inputInvalid();

        expectRejected(() => parser.parse(false, { schema }), error);
    });

    it('should throw on invalid limit', async () => {
        const schema = defineSchema({ pagination: { throwOnFailure: true } });

        const error = PaginationParseError.keyValueInvalid('limit');

        expectRejected(() => parser.parse({ limit: false }, { schema }), error);
    });

    it.each([
        ['10', 10],
        [10, 10],
        ['10.0', 10],
        ['1e1', 10],
        ['007', 7],
    ])('should read %j as a whole number', (value, expected) => {
        const output = parser.parse({ limit: value, offset: value });

        expect(interpreter.interpret(output)).toEqual({ limit: expected, offset: expected });
    });

    it.each([
        '1.5',
        1.5,
        '5abc',
        ' 5',
        '1_000',
        '0x10',
        '99999999999999999999',
        ['5', '9'],
        '',
    ])('should refuse %j as limit and offset', (value) => {
        const schema = defineSchema({ pagination: { throwOnFailure: true } });

        expectRejected(
            () => parser.parse({ limit: value }, { schema }),
            PaginationParseError.keyValueInvalid('limit'),
        );
        expectRejected(
            () => parser.parse({ offset: value }, { schema }),
            PaginationParseError.keyValueInvalid('offset'),
        );

        // without throwOnFailure the value is dropped, not misread.
        expect(interpreter.interpret(parser.parse({ limit: value, offset: value }))).toEqual({});
    });

    it('should throw on invalid offset', async () => {
        const schema = defineSchema({ pagination: { throwOnFailure: true } });

        const error = PaginationParseError.keyValueInvalid('offset');

        expectRejected(() => parser.parse({ offset: false }, { schema }), error);
    });
});
