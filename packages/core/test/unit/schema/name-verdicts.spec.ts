/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    FiltersSchema,
    KeyResolutionErrorCode,
    Parameter,
    ResolutionScope,
    SchemaRegistry,
} from '../../../src';

/**
 * The resolver asks the sub-schema for its name verdict under a global
 * symbol. Groups and aggregates refusing every key is covered in
 * call-wiring.spec.ts.
 */
describe('src/schema/resolver (name verdicts)', () => {
    const registry = new SchemaRegistry();

    it('should permit a pagination key', () => {
        const output = ResolutionScope.for(registry, Parameter.PAGINATION).resolveKey('limit');

        expect(output.success).toBe(true);
    });

    it('should keep the verdict when a subclass declares its own checkName', () => {
        class Filters extends FiltersSchema {
            checkName() {
                return undefined;
            }
        }

        const schema = new Filters({ allowed: ['id'] });
        const output = ResolutionScope.for(registry, Parameter.FILTERS, schema).resolveKey('name');

        expect(output).toMatchObject({ success: false, code: KeyResolutionErrorCode.KEY_NOT_PERMITTED });
    });

    it('should refuse a key when the schema carries no verdict (older copy)', () => {
        const schema = new FiltersSchema({ allowed: ['id'] });

        Object.defineProperty(schema, Symbol.for('rapiq.schema.checkName'), { value: undefined });

        const output = ResolutionScope.for(registry, Parameter.FILTERS, schema).resolveKey('id');

        expect(output).toMatchObject({ success: false, code: KeyResolutionErrorCode.KEY_NOT_PERMITTED });
    });
});
