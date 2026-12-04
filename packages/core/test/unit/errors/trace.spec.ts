/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AdapterError,
    BuildError,
    CodecError,
    ErrorCode,
    ErrorMessage,
} from '../../../src';

/**
 * A rapiq error carries a trace exactly when the client caused it, so an
 * endpoint answers `issues.length > 0` with a 400 and rethrows the rest.
 */
describe('src/errors (client traces)', () => {
    it('should trace an operand an adapter refused', () => {
        expect(AdapterError.keyValueInvalid('realm.id').issues).toEqual([{
            type: 'item',
            code: ErrorCode.KEY_VALUE_INVALID,
            path: ['realm', 'id'],
            message: ErrorMessage.keyValueInvalid('realm.id'),
        }]);
    });

    it('should trace an unknown codec stamp', () => {
        const error = CodecError.notResolvable('unknown');

        expect(error.issues).toEqual([{
            type: 'item',
            code: ErrorCode.CODEC_UNRESOLVABLE,
            path: [],
            message: error.message,
        }]);
    });

    it('should not trace an error the server caused', () => {
        // the same code, raised for a query the server built
        expect(BuildError.keyValueInvalid('realm.id').issues).toEqual([]);
        expect(AdapterError.featureUnsupported('regexp').issues).toEqual([]);
    });
});
