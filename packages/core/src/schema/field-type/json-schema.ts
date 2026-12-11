/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { SchemaError } from '../../errors';
import type { ObjectLiteral } from '../../types';
import { isObject, isUnsafeKey } from '../../utils';
import { isFieldType, normalizeFieldType } from './module';
import type { FieldTypeNormalized } from './types';

const STRING_FORMATS : readonly string[] = ['date', 'date-time', 'uuid'];

/** The keywords that restrict which values a node admits. */
const TYPE_KEYWORDS : readonly string[] = ['type', 'enum', 'const', 'format'];

/** The keywords a node may carry next to `$ref` or `allOf` without changing its type. */
const ANNOTATION_KEYWORDS : readonly string[] = [
    '$schema',
    '$id',
    '$anchor',
    '$comment',
    '$defs',
    'definitions',
    'title',
    'description',
    'default',
    'examples',
    'example',
    'deprecated',
    'readOnly',
    'writeOnly',
];

/**
 * The field types of the top-level `properties` of an object JSON
 * Schema (draft 2020-12, draft-07 or OpenAPI 3.x), as plain data for
 * `defineSchema({ types })`: the output of validup, zod
 * (`toJSONSchema`), TypeBox or valibot works alike.
 *
 * A `string` keeps the formats `date`, `date-time` and `uuid` (any
 * other format reads as a plain string), `enum` and `const` become an
 * enum of their type, `object` and `array` become `json`. A `null`
 * alternative (`['x', 'null']`, `nullable`, a `{ type: 'null' }` branch
 * of `anyOf`/`oneOf`, a `null` member) is skipped, local `$ref`s and a
 * single `allOf` branch are followed (at the root too), merged with the
 * keywords next to them. A property no field type
 * describes (a real union, a remote or cyclic `$ref`, several `allOf`
 * branches, an enum of mixed types) or whose name carries a dot or a
 * reserved segment gets no entry and stays untyped. JSON Schema has no
 * `bigint` and no `date` (a JS `Date`): spread an override for those.
 *
 * @throws SchemaError (`SCHEMA_FIELD_TYPE_INVALID`) for an input that
 * describes no object with `properties`.
 */
export function deriveFieldTypesFromJsonSchema(input: ObjectLiteral) : Record<string, FieldTypeNormalized> {
    const schema = resolveNode(input, input, new Set());

    if (!isObject(schema) || !isObject(schema.properties)) {
        throw SchemaError.fieldTypeSourceInvalid('the JSON Schema describes no object with properties');
    }

    const output : Record<string, FieldTypeNormalized> = {};

    for (const [key, property] of Object.entries(schema.properties)) {
        if (key.includes('.') || isUnsafeKey(key)) {
            continue;
        }

        const type = readNode(input, property, new Set());

        if (type) {
            output[key] = type;
        }
    }

    return output;
}

function readNode(
    root: ObjectLiteral,
    input: unknown,
    seen: Set<string>,
) : FieldTypeNormalized | undefined {
    const node = resolveNode(root, input, seen);

    if (!isObject(node)) {
        return undefined;
    }

    // a single allOf branch is merged by resolveNode: what is left
    // here is an intersection no field type describes.
    if (Array.isArray(node.allOf)) {
        return undefined;
    }

    const alternatives = Array.isArray(node.anyOf) ? node.anyOf : node.oneOf;

    if (Array.isArray(alternatives)) {
        // a type keyword next to the alternatives applies to each of
        // them: describing that intersection is left untyped.
        const constrained = TYPE_KEYWORDS.some((keyword) => Object.hasOwn(node, keyword));

        if (constrained) {
            return undefined;
        }

        const branches = alternatives.filter((branch) => !isNullNode(resolveNode(root, branch, new Set(seen))));

        return branches.length === 1 ?
            readNode(root, branches[0], seen) :
            undefined;
    }

    const type = readTypeName(node.type);

    if (type === null) {
        return undefined;
    }

    if (Array.isArray(node.enum) || Object.hasOwn(node, 'const')) {
        return readEnum(type, Array.isArray(node.enum) ? node.enum : [node.const]);
    }

    switch (type) {
        case 'string':
            return typeof node.format === 'string' && STRING_FORMATS.includes(node.format) ?
                { type, format: node.format } as FieldTypeNormalized :
                { type };
        case 'number':
        case 'integer':
        case 'boolean':
            return { type };
        case 'object':
        case 'array':
            return { type: 'json' };
        default:
            return undefined;
    }
}

/**
 * The one type a `type` keyword names once `null` is dropped
 * (`integer` next to `number` is a `number`): `undefined` for no type,
 * `null` for a union of types or a `null` alone.
 */
function readTypeName(input: unknown) : string | null | undefined {
    if (typeof input === 'undefined') {
        return undefined;
    }

    const names = (Array.isArray(input) ? input : [input])
        .filter((name) => name !== 'null');

    if (names.length === 2 && names.includes('number') && names.includes('integer')) {
        return 'number';
    }

    return names.length === 1 && typeof names[0] === 'string' ?
        names[0] :
        null;
}

/**
 * An enum of `type`, or of the type its members share when the schema
 * names none; a `boolean` enum is the plain `boolean`.
 */
function readEnum(type: string | undefined, input: unknown[]) : FieldTypeNormalized | undefined {
    const members = input.filter((member) => member !== null);

    if (members.length === 0) {
        return undefined;
    }

    const name = type || inferEnumType(members);

    if (name === 'boolean') {
        const booleans = members.every((member) => typeof member === 'boolean');

        return booleans ? { type: name } : undefined;
    }

    const output = { type: name, enum: members };

    return isFieldType(output) ? normalizeFieldType(output) : undefined;
}

function inferEnumType(members: unknown[]) : string | undefined {
    const kinds = new Set(members.map((member) => {
        if (Number.isSafeInteger(member)) {
            return 'integer';
        }

        return typeof member;
    }));

    if (kinds.size === 2 && kinds.has('integer') && kinds.has('number')) {
        return 'number';
    }

    const [kind] = kinds;

    return kinds.size === 1 && typeof kind === 'string' && ['string', 'integer', 'number', 'boolean'].includes(kind) ?
        kind :
        undefined;
}

function isNullNode(input: unknown) : boolean {
    if (!isObject(input)) {
        return false;
    }

    if (input.type === 'null' || (Object.hasOwn(input, 'const') && input.const === null)) {
        return true;
    }

    if (!Array.isArray(input.enum) || input.enum.length === 0) {
        return false;
    }

    const nulls = input.enum.every((member) => member === null);

    return nulls;
}

/**
 * Follow the local `$ref`s (`#/...` JSON pointers into `root`) and the
 * single `allOf` branch of a node: the target is merged with the
 * keywords next to it, since both apply (draft 2020-12, OpenAPI 3.1).
 * `undefined` for a remote, dangling or cyclic reference, and for a
 * keyword the node and its target both set to different values.
 */
function resolveNode(root: ObjectLiteral, input: unknown, seen: Set<string>) : unknown {
    let node = input;

    while (isObject(node)) {
        let target : unknown;
        let keyword : string;

        if (typeof node.$ref === 'string') {
            const ref : string = node.$ref;

            if (seen.has(ref) || !ref.startsWith('#/')) {
                return undefined;
            }

            seen.add(ref);
            target = readPointer(root, ref.substring(2));
            keyword = '$ref';
        } else if (Array.isArray(node.allOf) && node.allOf.length === 1) {
            [target] = node.allOf;
            keyword = 'allOf';
        } else {
            break;
        }

        node = mergeNode(target, node, keyword);
    }

    return node;
}

/**
 * The keywords of `target` and those of `node` besides `keyword` and
 * the annotations, or `undefined` when both set one differently.
 */
function mergeNode(target: unknown, node: ObjectLiteral, keyword: string) : unknown {
    const siblings = Object.keys(node)
        .filter((key) => key !== keyword && !ANNOTATION_KEYWORDS.includes(key));

    if (siblings.length === 0) {
        return target;
    }

    if (!isObject(target)) {
        return undefined;
    }

    const output : ObjectLiteral = { ...target };

    for (const key of siblings) {
        if (Object.hasOwn(output, key) && JSON.stringify(output[key]) !== JSON.stringify(node[key])) {
            return undefined;
        }

        output[key] = node[key];
    }

    return output;
}

function readPointer(root: ObjectLiteral, pointer: string) : unknown {
    let node : unknown = root;

    for (const raw of pointer.split('/')) {
        const segment = raw.replaceAll('~1', '/').replaceAll('~0', '~');

        if ((!isObject(node) && !Array.isArray(node)) || !Object.hasOwn(node, segment)) {
            return undefined;
        }

        node = (node as ObjectLiteral)[segment];
    }

    return node;
}
