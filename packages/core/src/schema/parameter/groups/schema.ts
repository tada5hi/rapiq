/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { SchemaError } from '../../../errors';
import { GROUP_FUNCTION_SLOTS } from '../../../parameter';
import type { IGroup } from '../../../parameter';
import type { MaybeAsync, ObjectLiteral } from '../../../types';
import type { KeyValidationVerdict } from '../../types';
import { assertKnownInputKeys, isCallIdentifierValid } from '../../../utils';
import { BaseSchema } from '../../base';
import { KeyResolutionErrorCode } from '../../resolver/constants';
import { describeCallFunctions, normalizeCallFunctions } from '../call';
import type { CallFunctionNormalized } from '../call';
import type { GroupsOptions, GroupsSchemaDescription } from './types';

const GROUPS_INPUT_KEYS = ['name', 'allowed', 'functions', 'validate'];

export class GroupsSchema<
    T extends ObjectLiteral = ObjectLiteral,
    CONTEXT = any,
> extends BaseSchema<GroupsOptions<T, CONTEXT>> {
    readonly allowed : string[];

    readonly allowedIsUndefined : boolean;

    readonly functions : Record<string, CallFunctionNormalized>;

    readonly functionsIsUndefined : boolean;

    // ---------------------------------------------------------

    constructor(options: GroupsOptions<T, CONTEXT> = {}) {
        super(options);

        assertKnownInputKeys(
            options,
            GROUPS_INPUT_KEYS,
            (key, suggestion) => SchemaError.keyUnknown(key, suggestion),
        );

        this.allowedIsUndefined = typeof options.allowed === 'undefined';

        if (!this.allowedIsUndefined && !Array.isArray(options.allowed)) {
            // spreading a string would permit each of its characters.
            throw SchemaError.functionInvalid('allowed', 'allowed is not an array');
        }

        this.allowed = [...(options.allowed ?? [])];

        for (const column of this.allowed) {
            if (!isCallIdentifierValid(column)) {
                throw SchemaError.functionInvalid(column, 'the column is not a valid identifier');
            }
        }

        this.functionsIsUndefined = typeof options.functions === 'undefined';
        this.functions = normalizeCallFunctions(GROUP_FUNCTION_SLOTS, options.functions, this.allowed);
    }

    // ---------------------------------------------------------

    /**
     * @internal
     */
    override checkName() : KeyResolutionErrorCode | undefined {
        // resolved term by term through resolveCallTerm, never by key:
        // refusing here keeps this parameter off the fail-open default.
        return KeyResolutionErrorCode.KEY_NOT_PERMITTED;
    }

    // ---------------------------------------------------------

    hasValidator() : boolean {
        return typeof this.options.validate !== 'undefined';
    }

    /**
     * Invoke the validate hook for one resolved group; accepts when
     * the schema declares none.
     */
    validate(group: IGroup, context: CONTEXT) : MaybeAsync<KeyValidationVerdict> {
        if (typeof this.options.validate === 'undefined') {
            return true;
        }

        return this.options.validate(group, context);
    }

    // ---------------------------------------------------------

    /**
     * Serialize the declared constraints; `params` shows the open slots
     * of each function only. Arrays are cloned.
     */
    describe() : GroupsSchemaDescription {
        return {
            allowed: this.allowedIsUndefined ? null : [...this.allowed],
            functions: this.functionsIsUndefined ? null : describeCallFunctions(this.functions),
        };
    }
}
