/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/**
 * The message text of every client-input failure, as pure builders.
 *
 * A failure surfaces through two channels, a thrown {@link ParseError} and a
 * plain-data {@link Issue}, and both must read identically: an aggregated
 * error is rebuilt from its issue, so a divergence here would change a thrown
 * message depending on the failure policy. Building the text without
 * constructing an `Error` also keeps the drop-mode trace free of stack capture.
 */
export const ErrorMessage = {
    inputInvalid: () => 'The shape of the input is not valid.',

    inputRejected: (count: number) => (count === 1 ?
        'The input was rejected: 1 violation.' :
        `The input was rejected: ${count} violations.`),

    syntaxInvalid: (details?: string) => (details ?
        `The input syntax is invalid: ${details}` :
        'The input syntax is invalid.'),

    keyNotPermitted: (name: string) => `The key ${name} is not permitted.`,

    keyInvalid: (key: string) => `The key ${key} is invalid.`,

    keyPathInvalid: (key: string) => `The key path ${key} is invalid.`,

    keyPathNotPermitted: (key: string) => `The key path ${key} is not permitted.`,

    keyValueInvalid: (key: string) => `The value of the key ${key} is invalid.`,

    keyValidateRejected: (key: string) => `The key ${key} was rejected by the schema validator.`,

    filterValueTypeInvalid: (key: string, type: string) => `The value of the key ${key} does not match the type ${type}.`,

    filterOperatorTypeInvalid: (operator: string, key: string, type: string) => `The filter operator ${operator} ` +
        `is not supported for the key ${key} of the type ${type}.`,

    keyExcludedLevelEmpty: (key: string) => `The key ${key} was excluded along with every other key of its level.`,
    keyRelationLevelEmpty: (key: string) => `The relation ${key} is read through an include, which leaves its level without a key of its own.`,

    keyCombinationNotIndexed: (keys: string[]) => `The key combination ${keys.join(', ')} is not indexed.`,

    operatorUnsupported: (operator: string) => `The operator ${operator} is not supported.`,

    operatorUnsupportedForKey: (operator: string, key: string) => `The filter operator ${operator} is not supported ` +
        `for the key ${key}.`,

    featureUnsupported: (feature: string) => `The feature ${feature} is not supported.`,

    keyResolverUnsupported: (key: string, parameter: string) => `The key ${key} is served by a key resolver, ` +
        `which the ${parameter} parameter cannot use.`,

    keyResolverElemMatchUnsupported: (key: string) => `The key ${key} is served by a key resolver, ` +
        'which an elemMatch interior cannot use.',

    keyResolverPrefixUnsupported: (key: string) => `The key ${key} is the prefix of the keys a key resolver serves: ` +
        'filter on a key below it.',

    keyComparisonUnsupported: (key: string) => `The database cannot compare the key ${key} with this operator.`,

    keyResolverRelationSelected: (key: string) => `The key ${key} reads the relation a key resolver loads its keys from.`,


    mergeConflict: (parameter: string) => `Merging would combine two different ${parameter} definitions.`,

    keyAmbiguous: (canonical: string, alias: string) => `The keys ${canonical} and ${alias} are two spellings of the ` +
        `same parameter. Use ${canonical}.`,

    limitExceeded: (limit: number) => `The pagination limit must not exceed the value of ${limit}.`,

    callArgumentsInvalid: (name: string) => `The arguments of ${name} are invalid.`,

    outputKeyDuplicate: (key: string) => `The output key ${key} is requested more than once.`,

    groupColumnDuplicate: (column: string) => `The column ${column} is grouped more than once.`,

    outputValueUnreadable: (key: string) => `The driver row carries no readable value for the output key ${key}.`,

    functionInvalid: (name: string, reason: string) => `The function ${name} is invalid: ${reason}.`,

    relationDefaultInvalid: (name: string, reason: string) => `The default relation ${name} is invalid: ${reason}.`,

    relationKeyValueRemoved: (name: string) => 'The relations option keyValue is removed: a key-value relation ' +
        `is no relation. List '${name}.*' in the fields and filters allow-lists, and serve the keys through a key ` +
        `resolver of the adapter with prefix: '${name}'.`,

    fieldRequiredInvalid: (name: string, reason: string) => `The required field ${name} is invalid: ${reason}.`,

    wildcardInvalid: (entry: string, reason: string) => `The wildcard entry ${entry} is invalid: ${reason}.`,

    fieldTypeInvalid: (key: string, reason: string) => `The type declared for ${key} is invalid: ${reason}.`,

    fieldTypeSourceInvalid: (reason: string) => `The field types cannot be derived: ${reason}.`,

    optionsConflict: (first: string, second: string) => `The options ${first} and ${second} cannot be combined.`,

    optionUnsupported: (option: string, reason: string) => `The option ${option} is not supported: ${reason}.`,

    fieldTypeMismatch: (reasons: string[]) => `The declared field types contradict their columns: ${reasons.join('; ')}.`,

    arrayColumnRelation: (name: string, declaration: string) => `The filters arrays entry ${name} is declared a ` +
        `relation by ${declaration}: an array column is never a relation, so a relation must not be listed in arrays.`,
} as const;
