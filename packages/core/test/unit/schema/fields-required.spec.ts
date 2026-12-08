/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { ErrorCode, defineSchema, isBaseError } from '../../../src';

type Record = {
    id: number,
    realmId: string,
    args: { k: string }[] | null,
    realm: { id: number },
};

function codeOf(fn: () => unknown) : string | undefined {
    try {
        fn();
    } catch (e) {
        return isBaseError(e) ? e.code : undefined;
    }

    return undefined;
}

describe('src/schema/parameter/fields (required)', () => {
    it('should take any top-level column of the record, a JSON one included', () => {
        const schema = defineSchema<Record>({
            fields: {
                allowed: ['id', 'args'],
                required: ['realmId', 'args'],
            },
        });

        expect(schema.fields.required).toEqual(['realmId', 'args']);

        // @ts-expect-error a dotted key is no top-level column
        expect(codeOf(() => defineSchema<Record>({ fields: { required: ['realm.id'] } }))).toEqual(ErrorCode.KEY_INVALID);
    });

    it('should refuse a wildcard prefix or a mapping alias set after the definition', () => {
        const schema = defineSchema<{ [key: string]: any }>({
            fields: {
                allowed: ['id', 'tenant', 'attributes.*'],
                mapping: { realmId: 'tenant' },
            },
        });

        expect(codeOf(() => schema.fields.setRequired(['attributes']))).toEqual(ErrorCode.KEY_INVALID);
        expect(codeOf(() => schema.fields.setRequired(['realmId']))).toEqual(ErrorCode.KEY_INVALID);
        expect(codeOf(() => schema.fields.setRequired(['tenant']))).toBeUndefined();
    });
});
