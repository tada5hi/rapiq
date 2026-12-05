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
import { toIssuePath } from '../utils';
import type {
    IKeyResolver,
    ResolveKeyOptions,
    ResolvedKey,
    ScopedKey,
    ToScopedKeysOptions,
} from './types';

/**
 * The readings of the query key `name` as a key of the records of a
 * relation path: one per dotted head that `isRelationPath` confirms,
 * walking the segments from the left and stopping at the first head it
 * does not confirm, longest relation path first; the root reading
 * (`{ scope: '', name }`) comes last. A key never splits at the last dot
 * alone: `attributes.app.theme` of the root reads as
 * `{ scope: '', name: 'attributes.app.theme' }` unless `attributes` is a
 * relation path.
 *
 * @internal
 */
export function toScopedKeys(
    name: string,
    options: ToScopedKeysOptions = {},
) : ScopedKey[] {
    const { isRelationPath } = options;
    const output : ScopedKey[] = [];

    let index = name.indexOf('.');

    while (index > 0 && index < name.length - 1) {
        const scope = name.substring(0, index);

        if (!isRelationPath || !isRelationPath(scope)) {
            break;
        }

        output.unshift({ scope, name: name.substring(index + 1) });

        index = name.indexOf('.', index + 1);
    }

    output.push({ scope: '', name });

    return output;
}

/**
 * Read the query key `name` through `resolvers`: the first reading of
 * {@link toScopedKeys} (longest relation path first) a resolver claims,
 * else the longest reading with no resolver. Two resolvers claiming one
 * reading are a server configuration fault
 * (`featureUnsupported('key-resolver:overlap')`).
 */
export function resolveKey<CONTEXT, RESOLVER extends IKeyResolver<CONTEXT, any, any>>(
    resolvers: readonly RESOLVER[],
    name: string,
    options: ResolveKeyOptions<CONTEXT>,
) : ResolvedKey<RESOLVER> {
    const readings = toScopedKeys(name, options);

    for (const key of readings) {
        let found : RESOLVER | undefined;

        for (const resolver of resolvers) {
            if (!resolver.has(key, options.context)) {
                continue;
            }

            if (found) {
                throw AdapterError.featureUnsupported('key-resolver:overlap');
            }

            found = resolver;
        }

        if (found) {
            return { key, resolver: found };
        }
    }

    return { key: readings[0] as ScopedKey, resolver: undefined };
}

/**
 * Whether the relation path `path` is `scope` or a relation below it.
 */
function isScopeWithin(path: string, scope: string) : boolean {
    return scope.length === 0 ||
        path === scope ||
        path.startsWith(`${scope}.`);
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
 * in its scope, and an operand counts as claimed only in that scope or a
 * relation below it, never by a reading of an outer scope (the root key
 * `user.locale` is no operand `locale` of a field of `user`). `ITSELF`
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

        const { scope } = resolve(field.name).key;

        for (const operand of collectConditionFields(condition)) {
            if (operand === ITSELF) {
                continue;
            }

            const resolved = resolve(scope.length > 0 ? `${scope}.${operand}` : operand);

            if (
                typeof resolved.resolver !== 'undefined' &&
                isScopeWithin(resolved.key.scope, scope)
            ) {
                throw AdapterError.featureUnsupported('fields:condition-key-resolver');
            }
        }
    }
}
