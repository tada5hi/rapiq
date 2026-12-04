/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '@rapiq/core';
import {
    Field,
    Fields,
    Query,
    Relation,
    Relations,
    eq,
    planCondition,
} from '@rapiq/core';
import type { KeyRelationContext, KeyRelationSourceOptions } from '../../../src';
import {
    BaseKeyRelationResolver,
    KeyResolverSet,
    createKeyRelationHydrate,
    planKeyRelationLoads,
} from '../../../src';
import { expectFeature } from '../key-value/utils';

type Where = ObjectLiteral;

class RowsRelationResolver extends BaseKeyRelationResolver<KeyRelationContext<Where>, Where> {
    constructor(options: KeyRelationSourceOptions) {
        super(options);
    }

    protected renderExists(interior: Where | true, negated: boolean) : Where {
        return { [this.relation]: { [negated ? 'none' : 'some']: interior === true ? {} : interior } };
    }

    protected renderKeyEquals(field: string, stored: string) : Where {
        return { [field]: stored };
    }

    protected renderValueEquals(field: string, _path: string, value: unknown) : Where {
        return { [field]: { equals: value } };
    }

    protected renderValuePresent(field: string) : Where {
        return { [field]: { not: null } };
    }
}

// users own settings; a user has a realm, a realm users.
const owners : Record<string, string> = {
    '': 'User',
    realm: 'Realm',
    'realm.users': 'User',
};

const context : KeyRelationContext<Where> = {
    ownerOf: (scope) => owners[scope],
    hasField: (owner, name) => owner === 'User' && ['id', 'email', 'settings', 'realm'].includes(name),
    isNullable: () => true,
    renderCondition: (condition) => JSON.parse(JSON.stringify(condition)),
};

function createKeys(...options: KeyRelationSourceOptions[]) {
    const resolvers = (options.length > 0 ? options : [{
        owner: 'User', 
        relation: 'settings', 
        keys: ['locale', 'theme'], 
    }])
        .map((item) => new RowsRelationResolver(item));
    const keys = new KeyResolverSet(resolvers, {
        context: () => context,
        isRelationPath: (path) => path in owners && path !== '',
    });

    keys.validate();

    return keys;
}

describe('src/key-relation', () => {
    it('renders a filter leaf as a relation filter, its negation as the exact complement', () => {
        const [resolver] = createKeys().resolvers;
        const plan = planCondition(eq('locale', 'de'))!;

        expect(resolver!.filter({ scope: '', name: 'locale' }, plan, context))
            .toEqual({ settings: { some: { AND: [{ name: 'locale' }, { value: { equals: 'de' } }] } } });
        expect(resolver!.filter({ scope: '', name: 'locale' }, planCondition(eq('locale', null))!, context))
            .toEqual({ settings: { none: { AND: [{ name: 'locale' }, { value: { not: null } }] } } });
    });

    it('refuses two resolvers of one owner reading one relation, and a name the owner stores itself', () => {
        expectFeature(() => createKeys(
            {
                owner: 'User', 
                relation: 'settings', 
                keys: ['locale'], 
            },
            {
                owner: 'User', 
                relation: 'settings', 
                keys: ['theme'], 
            },
        ), 'key-value:relation-shared');
        expectFeature(() => createKeys({
            owner: 'User', 
            relation: 'settings', 
            keys: ['email'], 
        }), 'key-value:overlap');
    });

    it('plans a load per level, refusing a relation of rows the query or the base selects itself', () => {
        const keys = createKeys();
        const read = (fields: string[], relations: string[] = []) => new Query({
            fields: new Fields(fields.map((name) => new Field(name))),
            relations: new Relations(relations.map((name) => new Relation(name))),
        });

        expect(planKeyRelationLoads(keys, read(['id', 'locale', 'realm.users.theme']), ['realm', 'realm.users']).map(({ load }) => [load.scope, load.args]))
            .toEqual([
                ['', { where: { name: { in: ['locale'] } } }],
                ['realm.users', { where: { name: { in: ['theme'] } } }],
            ]);

        expectFeature(() => planKeyRelationLoads(keys, read([], ['settings']), ['settings']), 'key-value:relation-selected');
        expectFeature(() => planKeyRelationLoads(keys, read(['locale', 'settings.name']), []), 'key-value:relation-selected');
        expectFeature(
            () => planKeyRelationLoads(keys, read(['locale']), [], (scope, relation) => scope === '' && relation === 'settings'),
            'key-value:relation-selected',
        );
    });

    it('hydrates each record once and removes the relation of rows', () => {
        const keys = createKeys();
        const hydrate = createKeyRelationHydrate(planKeyRelationLoads(keys, new Query({ fields: new Fields([new Field('locale')]) }), []));
        const records : ObjectLiteral[] = [{ settings: [{ name: 'locale', value: 'de' }, { name: 'LOCALE', value: 'x' }] }];

        hydrate(records);
        hydrate(records);

        expect(records).toEqual([{ locale: 'de' }]);
    });
});
