/*
 * Copyright (c) 2026.
 *  Author Peter Placzek (tada5hi)
 *  For the full copyright and license information,
 *  view the LICENSE file that was distributed with this source code.
 */

import { ITSELF } from '@rapiq/core';
import { ExpressionParser } from '@rapiq/parser-expression';
import { FREE_FORM_SEGMENT } from '../../oracle/core';
import type { AbstractCondition } from '../../requests/filters';
import type { Dialect } from './index';

function quote(value: string) : string {
    return `'${value.replace(/'/g, '\'\'')}'`;
}

/** packages/parser-expression.md: `ne` travels as `not(eq(...))`, values are single-quoted. */
function render(input: AbstractCondition) : string {
    switch (input.kind) {
        case 'leaf': {
            const value = quote(input.value[0] ?? '');

            switch (input.op) {
                case 'null':
                    return `eq(${input.field},null)`;
                case 'ne':
                    return `not(eq(${input.field},${value}))`;
                case 'in':
                    return `in(${input.field},${input.value.map(quote).join(',')})`;
                default:
                    return `${input.op}(${input.field},${value})`;
            }
        }
        case 'and':
        case 'or':
            return `${input.kind}(${input.children.map(render).join(',')})`;
        case 'not':
            return `not(${render(input.child)})`;
        case 'elemMatch':
            return `elemMatch(${input.field},${render(input.child)})`;
        case 'size':
            return `size(${input.field},${quote(`${input.value}`)})`;
    }

    return '';
}

/**
 * A key outside the free-form grammar (`attributes.-x`, `attributes.x.`)
 * is one the tokenizer cannot read, refused as `syntaxInvalid` where the
 * other dialects report a key code (guide/schemas.md, Wildcard entries).
 */
function namesUnreadableKey(input: AbstractCondition) : boolean {
    switch (input.kind) {
        case 'and':
        case 'or':
            return input.children.some(namesUnreadableKey);
        case 'not':
            return namesUnreadableKey(input.child);
        default: {
            const unreadable = input.field !== ITSELF && input.field.split('.').some((segment) => !FREE_FORM_SEGMENT.test(segment));

            return unreadable || (input.kind === 'elemMatch' && namesUnreadableKey(input.child));
        }
    }
}

export const EXPRESSION : Dialect = {
    name: 'expression',
    createParser: (registry) => new ExpressionParser(registry),
    renderFilters: render,
    differences: {
        failsFast: true,
        groupsIssuesByRelation: false,
        reordersConjuncts: false,
        divergesOn: () => false,
        cannotCompare: namesUnreadableKey,
    },
};
