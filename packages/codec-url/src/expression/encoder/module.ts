/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    IFields,
    IFilters,
    IPagination,
    IQuery,
    IRelations,
    ISorts,
    ParseParameterOptions,
} from '@rapiq/core';
import { Parameter, SchemaRegistry } from '@rapiq/core';
import {
    SimpleURLEncoder,
} from '../../simple/encoder';
import { URLParameter } from '../../constants';
import type { URLEncodeOptions } from '../../types';
import type { FieldTypeLookup } from '../../utils';
import {
    buildFieldTypeLookup,
    buildQueryParameters,
    buildSchemaPassOptions,
    includesParameter,
    intersectQueryParameters,
    isSchemaAware,
    isTextEncode,
    stripQueryFieldConditions,
} from '../../utils';
import { ExpressionURLDecoder } from '../decoder';
import { serializeFiltersExpression } from './filters';

/**
 * URL encoder for the expression dialect: the filter parameter
 * carries a single function-call expression
 * (filter=and(eq(name,'John'),or(...))) — nested compounds are
 * first-class. The other parameters share the simple
 * dialect's wire format.
 */
export class ExpressionURLEncoder {
    protected simple : SimpleURLEncoder;

    protected decoder : ExpressionURLDecoder;

    protected registry : SchemaRegistry;

    constructor(
        input?: SchemaRegistry,
        context: {
            simple?: SimpleURLEncoder,
            decoder?: ExpressionURLDecoder,
        } = {},
    ) {
        this.registry = input || new SchemaRegistry();
        this.simple = context.simple || new SimpleURLEncoder(input);
        this.decoder = context.decoder || new ExpressionURLDecoder(input);
    }

    /**
     * Encode a query to its wire format. When a schema (or strict
     * mode) is provided, the emitted output is validated the same
     * way the server-side decoder would treat it (see the simple
     * codec — identical semantics, expression filter syntax).
     *
     * @param input
     * @param options
     */
    encode(input: IQuery, options: URLEncodeOptions = {}): string | null {
        const typeOf = buildFieldTypeLookup(this.registry, options);
        const encoded = this.encodeParts(input, options.parameters, typeOf, isTextEncode(options));

        if (encoded === null || !isSchemaAware(options)) {
            return encoded;
        }

        // decode only parameters present in the input — validation
        // must not materialize schema defaults for absent ones.
        const parameters = intersectQueryParameters(
            buildQueryParameters(input),
            options.parameters,
        );

        const decoded = this.decoder.decode(encoded, buildSchemaPassOptions(options, parameters));

        if (!decoded) {
            return null;
        }

        return this.encodeParts(
            stripQueryFieldConditions(decoded),
            parameters,
            buildFieldTypeLookup(this.registry, options, true),
            isTextEncode(options),
        );
    }

    async encodeAsync(
        input: IQuery,
        options: URLEncodeOptions = {},
    ) : Promise<string | null> {
        const typeOf = buildFieldTypeLookup(this.registry, options);
        const encoded = this.encodeParts(input, options.parameters, typeOf, isTextEncode(options));

        if (encoded === null || !isSchemaAware(options)) {
            return encoded;
        }

        const parameters = intersectQueryParameters(
            buildQueryParameters(input),
            options.parameters,
        );

        const decoded = await this.decoder.decodeAsync(encoded, buildSchemaPassOptions(options, parameters));

        if (!decoded) {
            return null;
        }

        return this.encodeParts(
            stripQueryFieldConditions(decoded),
            parameters,
            buildFieldTypeLookup(this.registry, options, true),
            isTextEncode(options),
        );
    }

    encodeFields(input: IFields, options: ParseParameterOptions = {}) {
        return this.simple.encodeFields(input, options);
    }

    encodeFieldsAsync(input: IFields, options: ParseParameterOptions = {}) {
        return this.simple.encodeFieldsAsync(input, options);
    }

    encodeFilters(input: IFilters, options: ParseParameterOptions = {}) : string | null {
        const typeOf = buildFieldTypeLookup(this.registry, options);
        const encoded = this.serializeFilters(input, typeOf);

        if (encoded === null || !isSchemaAware(options)) {
            return encoded;
        }

        const decoded = this.decoder.decodeFilters(encoded, options);

        if (!decoded) {
            return null;
        }

        return this.serializeFilters(decoded, buildFieldTypeLookup(this.registry, options, true));
    }

    async encodeFiltersAsync(
        input: IFilters,
        options: ParseParameterOptions = {},
    ) : Promise<string | null> {
        const typeOf = buildFieldTypeLookup(this.registry, options);
        const encoded = this.serializeFilters(input, typeOf);

        if (encoded === null || !isSchemaAware(options)) {
            return encoded;
        }

        const decoded = await this.decoder.decodeFiltersAsync(encoded, options);

        if (!decoded) {
            return null;
        }

        return this.serializeFilters(decoded, buildFieldTypeLookup(this.registry, options, true));
    }

    encodePagination(input: IPagination, options: ParseParameterOptions = {}) {
        return this.simple.encodePagination(input, options);
    }

    encodePaginationAsync(input: IPagination, options: ParseParameterOptions = {}) {
        return this.simple.encodePaginationAsync(input, options);
    }

    encodeRelations(input: IRelations, options: ParseParameterOptions = {}) {
        return this.simple.encodeRelations(input, options);
    }

    encodeRelationsAsync(input: IRelations, options: ParseParameterOptions = {}) {
        return this.simple.encodeRelationsAsync(input, options);
    }

    encodeSorts(input: ISorts, options: ParseParameterOptions = {}) {
        return this.simple.encodeSorts(input, options);
    }

    encodeSortsAsync(input: ISorts, options: ParseParameterOptions = {}) {
        return this.simple.encodeSortsAsync(input, options);
    }

    // --------------------------------------------------

    protected encodeParts(
        query: IQuery,
        parameters?: `${Parameter}`[],
        typeOf?: FieldTypeLookup,
        text?: boolean,
    ) : string | null {
        const parts = [
            (!parameters || parameters.includes(Parameter.FIELDS)) ?
                this.simple.encodeFields(query.fields) :
                null,
            (!parameters || parameters.includes(Parameter.FILTERS)) ?
                this.serializeFilters(query.filters, typeOf, text) :
                null,
            (!parameters || parameters.includes(Parameter.PAGINATION)) ?
                this.simple.encodePagination(query.pagination) :
                null,
            (!parameters || parameters.includes(Parameter.RELATIONS)) ?
                this.simple.encodeRelations(query.relations) :
                null,
            (!parameters || includesParameter(parameters, Parameter.SORTS)) ?
                this.simple.encodeSorts(query.sorts) :
                null,
            // shared with the simple dialect; last, so every query
            // without them keeps its encoded string.
            (query.groups && (!parameters || parameters.includes(Parameter.GROUPS))) ?
                this.simple.encodeGroups(query.groups) :
                null,
            (query.aggregates && (!parameters || parameters.includes(Parameter.AGGREGATES))) ?
                this.simple.encodeAggregates(query.aggregates) :
                null,
        ].filter(Boolean);

        if (parts.length === 0) {
            return null;
        }

        return parts.join('&');
    }

    protected serializeFilters(
        input: IFilters,
        typeOf?: FieldTypeLookup,
        text?: boolean,
    ) : string | null {
        const expression = serializeFiltersExpression(input, typeOf, text);

        if (expression === null) {
            return null;
        }

        return `${URLParameter.FILTERS}=${encodeURIComponent(expression)}`;
    }
}
