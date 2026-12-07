/*
 * Copyright (c) 2021-2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ErrorCode,
    ParseError,
    RelationsParseError,
    defineRelationsSchema,
    defineSchema,
} from '@rapiq/core';
import type { Relations } from '@rapiq/core';
import { expectRejected, registry  } from '../../data';
import { SimpleRelationsParser } from '../../../src';

class RelationsSimpleInterpreter {
    interpret(input: Relations): string[] {
        return input.value.map((relation) => relation.name);
    }
}

describe('src/relations/index.ts', () => {
    let parser : SimpleRelationsParser;
    let interpreter : RelationsSimpleInterpreter;

    beforeAll(() => {
        parser = new SimpleRelationsParser(registry);
        interpreter = new RelationsSimpleInterpreter();
    });

    it('should parse simple relations', async () => {
        const schema = defineSchema({
            relations: { allowed: ['profile'] },
            throwOnFailure: true,
        });
        let output = parser.parse('profile', { schema });

        expect(interpreter.interpret(output)).toEqual(['profile']);

        output = parser.parse([], { schema });
        expect(interpreter.interpret(output)).toEqual([]);
    });

    it('should parse with invalid pattern', async () => {
        // invalid path
        const output = parser.parse(['profile!']);

        expect(interpreter.interpret(output)).toEqual([]);
    });

    it('should drop a path with an empty segment', async () => {
        const output = parser.parse(['realm..owner', 'realm.', '.realm', 'items']);

        expect(interpreter.interpret(output)).toEqual(['realm', 'items']);

        const issues = expectRejected(
            () => parser.parse(['realm..owner'], { throwOnFailure: true }),
            { code: ErrorCode.KEY_INVALID },
        );

        // one issue for the input, none for a synthesized `realm.` parent.
        expect(issues).toHaveLength(1);

        // a parent is synthesized only up to the first empty segment.
        expect(interpreter.interpret(parser.parse(['realm..owner.name', '.items.realm'])))
            .toEqual(['realm']);

        // a parent keeps the client's spelling, numeric segments included.
        expect(interpreter.interpret(parser.parse(['realm.0.bad!'])))
            .toEqual(['realm', 'realm.0']);

        for (const input of ['realm..owner.name', '.items.realm']) {
            expect(expectRejected(
                () => parser.parse([input], { throwOnFailure: true }),
                { code: ErrorCode.KEY_INVALID },
            )).toHaveLength(1);
        }
    });

    it('should parse ignore path pattern, if permitted by allowed key', async () => {
        const schema = defineSchema({ relations: { allowed: ['profile!'] } });

        // ignore path pattern, if permitted by an allowed key
        const output = parser.parse(['profile!'], { schema });

        expect(interpreter.interpret(output)).toEqual(['profile!']);
    });

    it('should parse with alias', async () => {
        const schema = defineSchema({
            relations: {
                allowed: ['profile'],
                mapping: { pro: 'profile' },
            },
        });

        // with alias
        const output = parser.parse('pro', { schema });

        expect(interpreter.interpret(output)).toEqual(['profile']);
    });

    it('should parse with nested alias', async () => {
        // with nested alias
        const output = parser.parse(['abc.realm'], { schema: 'user' });

        expect(interpreter.interpret(output)).toEqual([
            'items',
            'items.realm',
        ]);
    });

    it('should keep the full path of a dotted mapping target', async () => {
        const schema = defineSchema({
            relations: {
                allowed: ['items', 'items.realm'],
                mapping: { abc: 'items.realm' },
            },
        });

        const output = parser.parse(['abc'], { schema });

        // a nested path includes its parents (relations.md), also when an
        // alias names it: the input names no parent of its own.
        expect(interpreter.interpret(output)).toEqual(['items', 'items.realm']);
    });

    it('should include a path two aliases expand to once', async () => {
        const schema = defineSchema({
            relations: {
                allowed: ['items', 'items.realm'],
                mapping: { abc: 'items.realm', def: 'items.realm' },
            },
        });

        const output = parser.parse(['abc', 'def'], { schema });

        expect(interpreter.interpret(output)).toEqual(['items', 'items.realm']);
    });

    it('should parse with array input', async () => {
        // multiple data matching
        const output = parser.parse(['profile', 'abc'], { schema: defineSchema({ relations: { allowed: ['profile'] } }) });

        expect(interpreter.interpret(output)).toEqual(['profile']);
    });

    it('should parse with empty allowed', async () => {
        // no allowed
        const output = parser.parse(['profile'], { schema: defineSchema({ relations: { allowed: [] } }) });

        expect(interpreter.interpret(output)).toEqual([]);
    });

    it('should parse with undefined allowed', async () => {
        // non array, permit everything
        const output = parser.parse(['profile'], { schema: defineSchema({ relations: { allowed: undefined } }) });

        expect(interpreter.interpret(output)).toEqual(['profile']);
    });

    it('should parse with nested allowed', async () => {
        // nested data with alias
        const output = parser.parse([
            'items.realm',
        ], { schema: 'user' });

        expect(interpreter.interpret(output)).toEqual([
            'items',
            'items.realm',
        ]);
    });

    it('should pare with null input', async () => {
        // null data
        const output = parser.parse(null);

        expect(interpreter.interpret(output)).toEqual([]);
    });

    it('should throw on invalid input', async () => {
        const schema = defineSchema({ throwOnFailure: true });

        const error = RelationsParseError.inputInvalid();

        expectRejected(() => parser.parse(['foo', true], { schema }), error);
        expectRejected(() => parser.parse(false, { schema }), error);

        // the relations parameter throws its own error class
        expect(() => parser.parse(['foo', true], { schema })).toThrow(ParseError);
        expect(() => parser.parse(false, { schema })).toThrow(ParseError);
    });

    it('should throw on non allowed key', async () => {
        const schema = defineSchema({
            throwOnFailure: true,
            relations: { allowed: ['foo'] },
        });

        const error = RelationsParseError.keyNotPermitted('bar');

        expectRejected(() => parser.parse(['foo', 'bar'], { schema }), error);
    });

    it('should throw on invalid key', async () => {
        const schema = defineSchema({ throwOnFailure: true });

        const error = RelationsParseError.keyInvalid(',foo');

        expectRejected(() => parser.parse([',foo'], { schema }), error);
    });

    describe('validate hook on a bare relations sub-schema', () => {
        // no registry: a bare sub-schema is the only authority present.
        // With one, a REGISTERED child schema legitimately governs the
        // deeper hops instead, which is what the shared parser exercises.
        let bare : SimpleRelationsParser;

        beforeAll(() => {
            bare = new SimpleRelationsParser();
        });

        it('should invoke the hook and drop a rejected relation', () => {
            const seen : string[] = [];
            const schema = defineRelationsSchema({
                allowed: ['realm'],
                validate: (key: string) => {
                    seen.push(key);

                    return false;
                },
            });

            const output = bare.parse(['realm'], { schema });

            expect(seen).toEqual(['realm']);
            expect(interpreter.interpret(output)).toEqual([]);
        });

        it('should keep an accepted relation', () => {
            const schema = defineRelationsSchema({
                allowed: ['realm'],
                validate: () => true,
            });

            const output = bare.parse(['realm'], { schema });

            expect(interpreter.interpret(output)).toEqual(['realm']);
        });

        it('should gate every segment of a dotted path, not just the root', () => {
            const seen : string[] = [];
            const schema = defineRelationsSchema({
                allowed: ['realm', 'realm.child'],
                validate: (key: string) => {
                    seen.push(key);

                    return true;
                },
            });

            bare.parse(['realm.child'], { schema });

            // the bare schema is the only authority present, so it governs
            // every hop: a registry-backed parse asks each level's own hook
            expect(seen).toEqual(['realm', 'child']);
        });

        it('should drop a deep relation its hook rejects', () => {
            const schema = defineRelationsSchema({
                allowed: ['realm', 'realm.child'],
                validate: (key: string) => key !== 'child',
            });

            const output = bare.parse(['realm.child'], { schema });

            expect(interpreter.interpret(output)).toEqual(['realm']);
        });

        it('should throw a rejected relation under throwOnFailure', () => {
            const schema = defineRelationsSchema({
                allowed: ['realm'],
                throwOnFailure: true,
                validate: () => false,
            });

            expect(() => bare.parse(['realm'], { schema }))
                .toThrow(ParseError);
        });
    });
});
