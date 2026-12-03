/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    SchemaError,
    defineRelationsSchema,
    defineSchema,
} from '../../../src';

function definitionError(fn: () => unknown) : SchemaError {
    try {
        fn();
    } catch (e) {
        return e as SchemaError;
    }

    throw new Error('The definition was accepted.');
}

describe('relations.default definition', () => {
    it('accepts root relation names', () => {
        expect(defineRelationsSchema({ default: ['realm', 'user-roles', 'items_2'] }).default)
            .toEqual(['realm', 'user-roles', 'items_2']);
    });

    it('refuses a dotted entry', () => {
        const error = definitionError(() => defineRelationsSchema({ default: ['realm.owner'] }));

        expect(error).toBeInstanceOf(SchemaError);
        expect(error.code).toBe(ErrorCode.KEY_INVALID);
        expect(error.message).toContain('realm.owner');
    });

    it('refuses a mapping alias', () => {
        const error = definitionError(() => defineSchema({
            relations: {
                allowed: ['realm'],
                mapping: { domain: 'realm' },
                default: ['domain'],
            },
        }));

        expect(error).toBeInstanceOf(SchemaError);
        expect(error.code).toBe(ErrorCode.KEY_INVALID);
        expect(error.message).toContain('domain');
    });

    it('refuses an entry outside the relation name grammar', () => {
        for (const name of ['', ' ', 'realm owner', 'realm$']) {
            const error = definitionError(() => defineRelationsSchema({ default: [name] }));

            expect(error).toBeInstanceOf(SchemaError);
            expect(error.code).toBe(ErrorCode.KEY_INVALID);
        }
    });
});

describe('relations.allowed with a default', () => {
    it('folds the default into the declared allow-list', () => {
        const schema = defineRelationsSchema({ allowed: ['items'], default: ['realm', 'items'] });

        expect(schema.allowed).toEqual(['items', 'realm']);
    });

    it('makes the default the allow-list when none is declared', () => {
        expect(defineRelationsSchema({ default: ['realm'] }).allowed).toEqual(['realm']);
    });

    it('stays undefined when neither is declared', () => {
        expect(defineRelationsSchema({}).allowed).toBeUndefined();
    });

    it('computes the effective allow-list once', () => {
        const schema = defineRelationsSchema({ allowed: ['items'], default: ['realm'] });

        expect(schema.allowed).toBe(schema.allowed);
    });
});
