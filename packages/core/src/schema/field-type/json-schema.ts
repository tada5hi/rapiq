/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { SchemaError } from '../../errors';
import type { ObjectLiteral } from '../../types';
import { isObject, isPropertyNameValid, isReservedPropertyName } from '../../utils';
import { isFieldType, normalizeFieldType } from './module';
import type { FieldTypeNormalized } from './types';

const STRING_FORMATS : readonly string[] = ['date', 'date-time', 'uuid'];

/** The keywords that restrict which values a node admits. */
const TYPE_KEYWORDS : readonly string[] = ['type', 'enum', 'const', 'format'];

/**
 * The keywords a field type (or the root's `properties`) is read from:
 * any other keyword (an annotation, a length or range bound) never
 * changes it.
 */
const READ_KEYWORDS : readonly string[] = [...TYPE_KEYWORDS, '$ref', 'allOf', 'anyOf', 'oneOf', 'properties'];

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
 * of `anyOf`/`oneOf`, a `null` member) is skipped; the other branches
 * of an `anyOf`/`oneOf` join when they share a type (a union of
 * literals is an enum). Local `$ref`s and a single `allOf` branch are
 * followed (at the root too), merged with the keywords next to them. A
 * property no field type describes (a union of types, a remote or
 * cyclic `$ref`, several `allOf` branches, an enum of mixed types) or
 * whose name no filter key can address (see `isPropertyNameValid`, a
 * reserved name) gets no entry and stays untyped. JSON Schema has no
 * `bigint` and no `date` (a JS `Date`): spread an override for those.
 *
 * @throws SchemaError (`SCHEMA_FIELD_TYPE_INVALID`) for an input that
 * describes no object with `properties`.
 */
export function deriveFieldTypesFromJsonSchema(input: ObjectLiteral) : Record<string, FieldTypeNormalized> {
    const schema = resolveNode(input, input, new Set());

    if (!isObject(schema) || !isObject(schema.properties) || !admitsObject(schema.type)) {
        throw SchemaError.fieldTypeSourceInvalid('the JSON Schema describes no object with properties');
    }

    const output : Record<string, FieldTypeNormalized> = {};

    for (const [key, property] of Object.entries(schema.properties)) {
        if (!isPropertyNameValid(key) || isReservedPropertyName(key)) {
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

    if (Array.isArray(node.anyOf) || Array.isArray(node.oneOf)) {
        // a type keyword next to the alternatives, or both lists, apply
        // together: describing that intersection is left untyped.
        const constrained = TYPE_KEYWORDS.some((keyword) => Object.hasOwn(node, keyword)) ||
            (Object.hasOwn(node, 'anyOf') && Object.hasOwn(node, 'oneOf'));

        if (constrained) {
            return undefined;
        }

        const alternatives : unknown[] = Array.isArray(node.anyOf) ? node.anyOf : node.oneOf;
        const branches = alternatives.filter((branch) => !isNullNode(resolveNode(root, branch, new Set(seen))));

        return joinFieldTypes(branches.map((branch) => readNode(root, branch, new Set(seen))));
    }

    const type = readTypeName(node.type);

    if (type === null) {
        return undefined;
    }

    if (Object.hasOwn(node, 'const')) {
        // both apply: the const, if the enum admits it.
        const admitted = !Array.isArray(node.enum) ||
            node.enum.some((member: unknown) => JSON.stringify(member) === JSON.stringify(node.const));

        return admitted ? readEnum(type, [node.const]) : undefined;
    }

    if (Array.isArray(node.enum)) {
        return readEnum(type, node.enum);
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
 * The field type admitting the values of every branch of a union:
 * the branches share a type (`integer` next to `number` is a
 * `number`); enums join their members, a format survives only when
 * every branch carries it. `undefined` for no branch, an untyped one or
 * a union of types.
 */
function joinFieldTypes(input: (FieldTypeNormalized | undefined)[]) : FieldTypeNormalized | undefined {
    const types : FieldTypeNormalized[] = [];

    for (const type of input) {
        if (!type) {
            return undefined;
        }

        types.push(type);
    }

    if (types.length <= 1) {
        return types[0];
    }

    const name = readTypeName(types.map((type) => type.type));

    if (!name) {
        return undefined;
    }

    const members : unknown[] = [];
    const formats = new Set<unknown>();

    for (const type of types) {
        if ('enum' in type && type.enum) {
            members.push(...type.enum);
        } else {
            members.length = 0;

            break;
        }
    }

    if (members.length > 0) {
        return readEnum(name, [...new Set(members)]);
    }

    for (const type of types) {
        formats.add('format' in type ? type.format : undefined);
    }

    const [format] = formats;

    return formats.size === 1 && typeof format === 'string' ?
        { type: 'string', format } as FieldTypeNormalized :
        { type: name } as FieldTypeNormalized;
}

/**
 * Whether the root's `type` keyword admits an object (or names none).
 */
function admitsObject(input: unknown) : boolean {
    if (typeof input === 'undefined') {
        return true;
    }

    return Array.isArray(input) ? input.includes('object') : input === 'object';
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

    const names = [...new Set(Array.isArray(input) ? input : [input])]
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

    if (name === 'object' || name === 'array') {
        return { type: 'json' };
    }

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

    return kinds.size === 1 && typeof kind === 'string' && ['string', 'integer', 'number', 'boolean', 'object'].includes(kind) ?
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
 * keywords next to it, since both apply (draft 2019-09 and later,
 * OpenAPI 3.1); a root declaring an earlier draft keeps a `$ref`'s
 * target alone.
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
            // resolved apart, so its own $ref never takes the
            // keywords next to the allOf as siblings.
            target = resolveNode(root, node.allOf[0], seen);
            keyword = 'allOf';
        } else {
            break;
        }

        // draft-04 to draft-07 ignore the keywords next to a $ref.
        node = keyword === '$ref' && isLegacyDraft(root) ?
            target :
            mergeNode(target, node, keyword);
    }

    return node;
}

/**
 * Whether the root declares a draft before 2019-09 (`$schema`), where a
 * `$ref` replaces the keywords next to it.
 */
function isLegacyDraft(root: ObjectLiteral) : boolean {
    return typeof root.$schema === 'string' && /draft-0[4-7]/.test(root.$schema);
}

/**
 * The keywords of `target` and the read keywords of `node` besides
 * `keyword`, or `undefined` when both set one differently.
 */
function mergeNode(target: unknown, node: ObjectLiteral, keyword: string) : unknown {
    const siblings = Object.keys(node)
        .filter((key) => key !== keyword && READ_KEYWORDS.includes(key));

    if (siblings.length === 0) {
        return target;
    }

    // `true` admits every value: the siblings alone describe the node.
    if (target === true) {
        target = {};
    }

    if (!isObject(target)) {
        return undefined;
    }

    const output : ObjectLiteral = { ...target };

    for (const key of siblings) {
        if (key === 'properties' && isObject(output.properties) && isObject(node.properties)) {
            output.properties = mergeProperties(output.properties, node.properties);

            continue;
        }

        if (Object.hasOwn(output, key) && JSON.stringify(output[key]) !== JSON.stringify(node[key])) {
            return undefined;
        }

        output[key] = node[key];
    }

    return output;
}

/**
 * The properties of both sides: a name both declare applies both
 * schemas (an `allOf` of the two, untyped unless they are equal).
 */
function mergeProperties(target: ObjectLiteral, input: ObjectLiteral) : ObjectLiteral {
    // no prototype: a `__proto__` property name stays an own key.
    const output : ObjectLiteral = Object.create(null);

    for (const [key, value] of Object.entries(target)) {
        output[key] = value;
    }

    for (const [key, value] of Object.entries(input)) {
        output[key] = Object.hasOwn(output, key) && JSON.stringify(output[key]) !== JSON.stringify(value) ?
            { allOf: [output[key], value] } :
            value;
    }

    return output;
}

function readPointer(root: ObjectLiteral, input: string) : unknown {
    // a $ref is a URI fragment: percent-decoded as a whole before it is
    // split into tokens and their escapes (`~1`, `~0`) are read.
    let pointer : string;

    try {
        pointer = decodeURIComponent(input);
    } catch {
        return undefined;
    }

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
