/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    BuildError,
    ParseError,
    isAdapterError,
    isBaseError,
} from '../../../src';

describe('src/errors/check.ts', () => {
    it('should recognize an adapter error as an adapter error and a base error', () => {
        const error = AdapterError.keyValueInvalid('realm.id');

        expect(isAdapterError(error)).toBeTruthy();
        expect(isBaseError(error)).toBeTruthy();
    });

    it('should not recognize the other error classes as adapter errors', () => {
        // BuildError shares KEY_VALUE_INVALID: raised for a server-built query
        expect(isAdapterError(BuildError.keyValueInvalid('realm.id'))).toBeFalsy();
        expect(isAdapterError(ParseError.inputRejected([]))).toBeFalsy();
        expect(isAdapterError(new Error('foreign'))).toBeFalsy();
        expect(isAdapterError(undefined)).toBeFalsy();
    });

    it('should narrow to the capability tag of a feature refusal', () => {
        const error : unknown = AdapterError.featureUnsupported('regexp');

        expect(isAdapterError(error) && error.feature).toBe('regexp');
    });

    it('should recognize an adapter error after a round trip', () => {
        const revived = JSON.parse(JSON.stringify(AdapterError.keyValueInvalid('realm.id')));

        expect(revived).not.toBeInstanceOf(Error);
        expect(isAdapterError(revived)).toBeTruthy();
    });
});
