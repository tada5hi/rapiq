/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Datamodel } from '../../src';

const scalar = (name: string, type: string, isRequired = true) => ({
    name,
    kind: 'scalar',
    isList: false,
    isRequired,
    type,
    ...(name === 'id' ? { isId: true } : {}),
});

const relation = (name: string, type: string, isList: boolean, isRequired = true) => ({
    name,
    kind: 'object',
    isList,
    isRequired,
    type,
});

/**
 * Shaped exactly like `Prisma.dmmf.datamodel` so the fixture doubles
 * as a check that a real datamodel is assignable.
 */
export const datamodel : Datamodel = {
    models: [
        {
            name: 'User',
            fields: [
                scalar('id', 'Int'),
                scalar('first_name', 'String'),
                scalar('last_name', 'String'),
                scalar('email', 'String'),
                scalar('age', 'Int'),
                scalar('address', 'String', false),
                scalar('created_at', 'DateTime', false),
                scalar('realm_id', 'Int', false),
                relation('realm', 'Realm', false, false),
                relation('items', 'Item', true),
            ],
        },
        {
            name: 'Realm',
            fields: [
                scalar('id', 'Int'),
                scalar('name', 'String'),
                scalar('description', 'String', false),
            ],
        },
        {
            name: 'Item',
            fields: [
                scalar('id', 'Int'),
                scalar('title', 'String'),
                scalar('color', 'String', false),
                scalar('realm_id', 'Int', false),
                // a to-ONE nested under the to-many: a condition on it
                // can only be satisfied per element, so it pins the
                // same-element binding contract
                relation('realm', 'Realm', false, false),
            ],
        },
    ],
};

/**
 * The fixture with the key-value side tables and the back relations
 * reaching their records (`realm.users`, `items.user`): the key-value
 * source specs only, so the schema derivation specs keep their shape.
 */
export const keyValueDatamodel : Datamodel = {
    models: [
        ...datamodel.models.map((model) => {
            if (model.name === 'User') {
                return {
                    ...model,
                    fields: [
                        ...model.fields,
                        relation('settings', 'UserSetting', true),
                        relation('attributeRows', 'UserAttribute', true),
                    ],
                };
            }

            if (model.name === 'Realm') {
                return { ...model, fields: [...model.fields, relation('users', 'User', true)] };
            }

            if (model.name === 'Item') {
                return {
                    ...model,
                    fields: [
                        ...model.fields,
                        scalar('user_id', 'Int'),
                        relation('user', 'User', false),
                    ],
                };
            }

            return model;
        }),
        {
            name: 'UserSetting',
            fields: [
                scalar('id', 'Int'),
                scalar('user_id', 'Int'),
                scalar('kind', 'String'),
                scalar('name', 'String'),
                scalar('value', 'String', false),
                relation('user', 'User', false),
            ],
        },
        {
            name: 'UserAttribute',
            fields: [
                scalar('id', 'Int'),
                scalar('user_id', 'Int'),
                scalar('name', 'String'),
                scalar('value', 'String', false),
                relation('user', 'User', false),
            ],
        },
    ],
};

/**
 * A model holding a `BigInt` column, kept apart from the parity
 * fixture: the bigint field type spec only.
 */
export const ledgerDatamodel : Datamodel = {
    models: [
        {
            name: 'Ledger',
            fields: [
                scalar('id', 'Int'),
                scalar('seq', 'BigInt'),
                scalar('name', 'String'),
            ],
        },
    ],
};
