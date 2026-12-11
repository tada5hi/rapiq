/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { FieldType } from './types';

function stringifyMember(input: string | number) : string {
    return typeof input === 'string' ? `'${input}'` : `${input}`;
}

/**
 * A field type as a message prints it: the short name for a type
 * carrying neither format nor enum (`integer`), the object otherwise
 * (`{ type: 'string', format: 'date-time' }`,
 * `{ type: 'string', enum: ['a', 'b'] }`).
 */
export function stringifyFieldType(input: FieldType) : string {
    if (typeof input === 'string') {
        return input;
    }

    const parts = [`type: '${input.type}'`];

    if ('format' in input && typeof input.format !== 'undefined') {
        parts.push(`format: '${input.format}'`);
    }

    if ('enum' in input && typeof input.enum !== 'undefined') {
        parts.push(`enum: [${input.enum.map(stringifyMember).join(', ')}]`);
    }

    return parts.length === 1 ? input.type : `{ ${parts.join(', ')} }`;
}
