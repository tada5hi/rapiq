/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { SchemaError } from '../../errors';
import type { ObjectLiteral } from '../../types';
import { toIssuePath } from '../../utils';
import { Schema } from '../module';
import type { SchemaLookup } from './types';

export class SchemaRegistry<CONTEXT = any> {
    protected entities : Map<string, Schema<any, CONTEXT>>;

    // ----------------------------------------------------

    constructor() {
        this.entities = new Map<string, Schema<any, CONTEXT>>();
    }

    // ----------------------------------------------------

    add<T extends ObjectLiteral>(schema: Schema<T, CONTEXT>) {
        if (typeof schema.name === 'undefined') {
            throw SchemaError.nameUndefined();
        }

        this.entities.set(schema.name, schema);
    }

    drop(name: string) {
        this.entities.delete(name);
    }

    // ----------------------------------------------------

    get<
        T extends ObjectLiteral = ObjectLiteral,
    >(name: Schema<T, CONTEXT> | string): Schema<T, CONTEXT> | undefined {
        if (typeof name === 'string') {
            return this.entities.get(name);
        }

        return name;
    }

    getOrFail<
        T extends ObjectLiteral = ObjectLiteral,
    >(name: string | Schema<T, CONTEXT>): Schema<T, CONTEXT> {
        const schema = this.get(name);

        if (typeof schema === 'undefined') {
            throw SchemaError.notResolvable(name as string);
        }

        return schema;
    }

    /**
     * Every registered schema, in registration order. The array is a fresh
     * snapshot the caller owns: sorting or splicing it changes nothing here,
     * and a later {@link add} or {@link drop} leaves an array already held
     * untouched. Its elements are the live instances {@link get} returns, so
     * one can be handed straight back to a parser, a codec or an adapter.
     */
    getAll() : Schema<any, CONTEXT>[] {
        return Array.from(this.entities.values());
    }

    /**
     * The lookup of the schema of the records each relation path reaches
     * from `root` (`''` for the root itself): a relation maps to the
     * schema its parent's `schemaMapping` names, else to the schema of its
     * own name, the way a parse resolves it. `root` is a registered name
     * or a schema object, registered or not; the lookup answers undefined
     * for a path reaching records without a registered schema.
     */
    createLookup(root: Schema<any, CONTEXT> | string) : SchemaLookup {
        return (path) => {
            let schema : Schema<any> | undefined = this.get(root);

            if (path.length === 0) {
                return schema;
            }

            for (const segment of toIssuePath(path)) {
                if (!schema) {
                    return undefined;
                }

                schema = this.get(schema.mapSchema(segment));
            }

            return schema;
        };
    }

    // ----------------------------------------------------

    resolve(...input: (undefined | Schema | string)[]) : Schema | undefined {
        const normalized : (Schema | string)[] = [];

        for (const current of input) {
            if (typeof current === 'string') {
                normalized.push(...current.split('.'));
            } else if (current instanceof Schema) {
                normalized.push(current);
            }
        }

        let current : Schema | undefined;

        while (normalized.length > 0) {
            const next = normalized.shift();

            if (next) {
                if (next instanceof Schema) {
                    current = next;
                } else if (current) {
                    current = this.get(current.mapSchema(next));
                } else {
                    current = this.get(next);
                }
            }
        }

        return current;
    }
}
