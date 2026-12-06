/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { arrayToPath } from 'pathtrace';
import { AdapterError } from '../errors';
import type { IField, IQuery } from '../parameter';
import { ITSELF, collectConditionFields, isGroupedQuery } from '../parameter';
import { FieldOperator } from '../schema';
import { stringifyKey, toIssuePath } from '../utils';
import type {
    IKeyResolver,
    KeyReading,
    KeyReadingOptions,
    KeyResolverMap,
    ResolveKeyOptions,
    ResolvedKey,
    SchemaKey,
} from './types';

/**
 * The readings of the query key `name` as a key of the records of a
 * relation path: one per dotted head that `isRelationPath` confirms,
 * walking the segments from the left and stopping at the first head it
 * does not confirm, longest relation path first; the root reading
 * (`{ path: '', name }`) comes last. A key never splits at the last dot
 * alone: `attributes.app.theme` of the root reads as
 * `{ path: '', name: 'attributes.app.theme' }` unless `attributes` is a
 * relation path.
 *
 * @internal
 */
export function toKeyReadings(
    name: string,
    options: KeyReadingOptions = {},
) : KeyReading[] {
    const { isRelationPath } = options;
    const output : KeyReading[] = [];

    let index = name.indexOf('.');

    while (index > 0 && index < name.length - 1) {
        const path = name.substring(0, index);

        if (!isRelationPath || !isRelationPath(path)) {
            break;
        }

        output.unshift({ path, name: name.substring(index + 1) });

        index = name.indexOf('.', index + 1);
    }

    output.push({ path: '', name });

    return output;
}

/**
 * The resolvers registered under `schema`.
 */
function resolversOf<RESOLVER>(resolvers: KeyResolverMap<RESOLVER>, schema: string) : readonly RESOLVER[] {
    return Object.hasOwn(resolvers, schema) ? resolvers[schema] as readonly RESOLVER[] : [];
}

/**
 * Read the query key `name` through the resolvers of the schema of each
 * reading's records: the first reading of {@link toKeyReadings} (longest
 * relation path first) a resolver of its schema claims, else the longest
 * reading with no resolver. A reading whose records have no schema is
 * served by no resolver. Two resolvers claiming one key are a server
 * configuration fault (`featureUnsupported('key-resolver:overlap')`).
 *
 * Without `schemaOf` the query carries no schema information: the
 * schema of no reading is known, so no resolver is asked about one, and
 * a reading a resolver of any schema would claim is refused rather than
 * guessed (`featureUnsupported('key-resolver:schema')`, a server
 * configuration fault: parse the query against a schema, or tell the
 * adapter the schema of a query built by hand).
 */
export function resolveKey<CONTEXT, RESOLVER extends IKeyResolver<CONTEXT, any, any, any>>(
    name: string,
    options: ResolveKeyOptions<CONTEXT, RESOLVER>,
) : ResolvedKey<RESOLVER> {
    const readings = toKeyReadings(name, options);
    const { resolvers, schemaOf } = options;

    if (!schemaOf) {
        for (const reading of readings) {
            const context = options.context(reading.path);

            for (const [schema, items] of Object.entries(resolvers)) {
                const claimed = items.some((resolver) => resolver.has({ schema, name: reading.name }, context));

                if (claimed) {
                    throw AdapterError.featureUnsupported(
                        'key-resolver:schema',
                        `A key resolver of the schema ${schema} serves the key ${stringifyKey(reading)}, ` +
                        'but the schema of the query\'s records is unknown: parse the query against a schema, ' +
                        'or tell the adapter the schema and the registry of a query built by hand.',
                    );
                }
            }
        }

        return { path: readings[0]!.path, name: readings[0]!.name };
    }

    for (const reading of readings) {
        const schema = schemaOf(reading.path);

        if (typeof schema === 'undefined') {
            continue;
        }

        const key : SchemaKey = { schema, name: reading.name };
        const context = options.context(reading.path);
        let found : RESOLVER | undefined;

        for (const resolver of resolversOf(resolvers, schema)) {
            if (!resolver.has(key, context)) {
                continue;
            }

            if (found) {
                throw AdapterError.featureUnsupported('key-resolver:overlap');
            }

            found = resolver;
        }

        if (found) {
            return {
                path: reading.path,
                name: reading.name,
                key,
                resolver: found,
            };
        }
    }

    return { path: readings[0]!.path, name: readings[0]!.name };
}

/**
 * Register key resolvers by the name of the schema whose records they
 * serve: `defineKeyResolvers({ user: [...], realm: [...] })`. A resolver
 * of `user` serves the keys of every user record a query reaches: the
 * root of a users query, `user.<key>` of an items query, two relation
 * paths of one query alike. The map is frozen and holds no state, so
 * one module-level map serves every adapter and every read; an adapter
 * takes it as its `keyResolvers` option, and a read may add a map of its
 * own.
 */
export function defineKeyResolvers<RESOLVER>(
    input: Readonly<Record<string, readonly RESOLVER[]>>,
) : KeyResolverMap<RESOLVER> {
    return Object.freeze(Object.fromEntries(
        Object.entries(input).map(([schema, items]) => [schema, Object.freeze([...items])]),
    ));
}

/**
 * Whether the relation path `path` is `base` or a relation below it.
 */
function isPathWithin(path: string, base: string) : boolean {
    return base.length === 0 ||
        path === base ||
        path.startsWith(`${base}.`);
}

/**
 * Refuse what every adapter refuses on a claimed key, which is only
 * mounted onto the record after the record was read: a sort by one
 * (`featureUnsupported('sorts:key-resolver')`), a group or a measure
 * over one (`groups:key-resolver`, `aggregates:key-resolver`), an
 * include naming one (`relations:key-resolver`: a key, a wildcard prefix
 * included, is no relation; its keys are read through the fieldset),
 * and the condition of an included field (`Field.condition`, hiding the
 * field's value on some rows) reading one as an operand
 * (`fields:condition-key-resolver`). The operands of a condition are
 * keys of the records its field is read from: `resolve` places the field
 * at its relation path, and an operand counts as claimed only at that
 * path or a relation below it, never by a reading of an outer path (the
 * root key `user.locale` is no operand `locale` of a field of `user`). `ITSELF`
 * addresses the record (or the field) itself, no key, and an excluded
 * field is never projected, so its condition never runs. Each refusal of
 * a key the request named carries an issue trace at that key, so it is
 * answered with a 400. The condition of a field is the server's own (a
 * fields hook attaches it), so its refusal is a server configuration
 * fault and carries none.
 */
export function assertKeyUsage(
    query: Pick<IQuery, 'fields' | 'sorts' | 'groups' | 'aggregates' | 'relations'>,
    resolve: (name: string) => ResolvedKey<unknown>,
) : void {
    const claims = (name: string) => typeof resolve(name).resolver !== 'undefined';

    for (const relation of query.relations.value) {
        if (claims(relation.name)) {
            throw AdapterError.keyResolverUnsupported('relations', relation.name);
        }

        // a hand-built include carries no parent relations (the parser
        // adds them, the builder does not), so a path below a claimed
        // key is refused at that key.
        const segments = toIssuePath(relation.name);

        for (let i = 1; i < segments.length; i++) {
            const prefix = arrayToPath(segments.slice(0, i));

            if (claims(prefix)) {
                throw AdapterError.keyResolverUnsupported('relations', prefix);
            }
        }
    }

    // a grouped read sorts by its output keys (group and aggregate names),
    // never by a record key, so only an ungrouped sort can read a claimed key;
    // the group and aggregate lowerings below still are.
    if (!isGroupedQuery(query)) {
        for (const sort of query.sorts.value) {
            if (claims(sort.name)) {
                throw AdapterError.keyResolverUnsupported('sorts', sort.name);
            }
        }
    }

    for (const group of query.groups?.value || []) {
        const field = group.lowering?.field ?? group.name;

        if (claims(field)) {
            throw AdapterError.keyResolverUnsupported('groups', field);
        }
    }

    for (const aggregate of query.aggregates?.value || []) {
        const field = aggregate.lowering?.field;

        if (typeof field !== 'undefined' && claims(field)) {
            throw AdapterError.keyResolverUnsupported('aggregates', field);
        }
    }

    for (const field of query.fields.value as IField[]) {
        const { condition } = field;

        if (!condition || field.operator === FieldOperator.EXCLUDE) {
            continue;
        }

        const { path } = resolve(field.name);

        for (const operand of collectConditionFields(condition)) {
            if (operand === ITSELF) {
                continue;
            }

            const resolved = resolve(path.length > 0 ? `${path}.${operand}` : operand);

            if (
                typeof resolved.resolver !== 'undefined' &&
                isPathWithin(resolved.path, path)
            ) {
                throw AdapterError.featureUnsupported('fields:condition-key-resolver');
            }
        }
    }
}
