/*
 * Copyright (c) 2025.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    IAggregates,
    IField,
    IFields,
    IFilter,
    IFilters,
    IGroups,
    IPagination,
    IQuery,
    IRelations,
    ISorts,
    ParseParameterOptions,
} from '@rapiq/core';
import { SchemaRegistry } from '@rapiq/core';
import {
    buildFieldTypeLookup,
    buildQueryParameters,
    buildSchemaPassOptions,
    intersectQueryParameters,
    isSchemaAware,
    isTextEncode,
    stripFieldConditions,
    stripQueryFieldConditions,
} from '../../utils';
import type { URLEncodeOptions } from '../../types';
import { SimpleURLDecoder } from '../decoder';
import type { ISerializer } from './serializer';
import { QueryVisitor } from './visitors';

export class SimpleURLEncoder {
    protected visitor : QueryVisitor;

    protected decoder : SimpleURLDecoder;

    protected registry : SchemaRegistry;

    constructor(
        input?: SchemaRegistry,
        context: { decoder?: SimpleURLDecoder } = {},
    ) {
        this.registry = input || new SchemaRegistry();
        this.visitor = new QueryVisitor();
        this.decoder = context.decoder || new SimpleURLDecoder(input);
    }

    /**
     * Encode a query to its wire format. When a schema (or strict
     * mode) is provided, the emitted output is validated the same
     * way the server-side decoder would treat it: disallowed keys
     * are dropped, schema mappings/defaults/clamps are applied, and
     * `throwOnFailure` (on the schema) opts into throwing instead —
     * early client-side feedback with exact parser semantics.
     *
     * @param input
     * @param options
     */
    encode(input: IQuery, options: URLEncodeOptions = {}): string | null {
        this.visitor.reset(buildFieldTypeLookup(this.registry, options), isTextEncode(options));

        const encoded = this.runSerializer(this.visitor.visitQuery(input, options.parameters));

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

        this.visitor.reset(buildFieldTypeLookup(this.registry, options, true), isTextEncode(options));

        return this.runSerializer(
            this.visitor.visitQuery(stripQueryFieldConditions(decoded), parameters),
        );
    }

    async encodeAsync(
        input: IQuery,
        options: URLEncodeOptions = {},
    ) : Promise<string | null> {
        this.visitor.reset(buildFieldTypeLookup(this.registry, options), isTextEncode(options));

        const encoded = this.runSerializer(this.visitor.visitQuery(input, options.parameters));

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

        this.visitor.reset(buildFieldTypeLookup(this.registry, options, true), isTextEncode(options));

        return this.runSerializer(
            this.visitor.visitQuery(stripQueryFieldConditions(decoded), parameters),
        );
    }

    encodeFields(input: IFields, options: ParseParameterOptions = {}) {
        this.visitor.reset();

        const encoded = this.runSerializer(this.visitor.visitFields(input));

        if (encoded === null || !isSchemaAware(options)) {
            return encoded;
        }

        const decoded = this.decoder.decodeFields(encoded, options);

        if (!decoded) {
            return null;
        }

        this.visitor.reset();

        return this.runSerializer(this.visitor.visitFields(stripFieldConditions(decoded)));
    }

    async encodeFieldsAsync(
        input: IFields,
        options: ParseParameterOptions = {},
    ) : Promise<string | null> {
        this.visitor.reset();

        const encoded = this.runSerializer(this.visitor.visitFields(input));

        if (encoded === null || !isSchemaAware(options)) {
            return encoded;
        }

        const decoded = await this.decoder.decodeFieldsAsync(encoded, options);

        if (!decoded) {
            return null;
        }

        this.visitor.reset();

        return this.runSerializer(this.visitor.visitFields(stripFieldConditions(decoded)));
    }

    encodeField(input: IField) {
        this.visitor.reset();

        return this.runSerializer(this.visitor.visitField(input));
    }

    encodeFilters(input: IFilters, options: ParseParameterOptions = {}) {
        this.visitor.reset(buildFieldTypeLookup(this.registry, options));

        const encoded = this.runSerializer(this.visitor.visitFilters(input));

        if (encoded === null || !isSchemaAware(options)) {
            return encoded;
        }

        const decoded = this.decoder.decodeFilters(encoded, options);

        if (!decoded) {
            return null;
        }

        this.visitor.reset(buildFieldTypeLookup(this.registry, options, true));

        return this.runSerializer(this.visitor.visitFilters(decoded));
    }

    async encodeFiltersAsync(
        input: IFilters,
        options: ParseParameterOptions = {},
    ) : Promise<string | null> {
        this.visitor.reset(buildFieldTypeLookup(this.registry, options));

        const encoded = this.runSerializer(this.visitor.visitFilters(input));

        if (encoded === null || !isSchemaAware(options)) {
            return encoded;
        }

        const decoded = await this.decoder.decodeFiltersAsync(encoded, options);

        if (!decoded) {
            return null;
        }

        this.visitor.reset(buildFieldTypeLookup(this.registry, options, true));

        return this.runSerializer(this.visitor.visitFilters(decoded));
    }

    encodeFilter(input: IFilter) {
        this.visitor.reset();

        return this.runSerializer(this.visitor.visitFilter(input));
    }

    encodePagination(input: IPagination, options: ParseParameterOptions = {}) {
        this.visitor.reset();

        const encoded = this.runSerializer(this.visitor.visitPagination(input));

        if (encoded === null || !isSchemaAware(options)) {
            return encoded;
        }

        const decoded = this.decoder.decodePagination(encoded, options);

        if (!decoded) {
            return null;
        }

        this.visitor.reset();

        return this.runSerializer(this.visitor.visitPagination(decoded));
    }

    async encodePaginationAsync(
        input: IPagination,
        options: ParseParameterOptions = {},
    ) : Promise<string | null> {
        this.visitor.reset();

        const encoded = this.runSerializer(this.visitor.visitPagination(input));

        if (encoded === null || !isSchemaAware(options)) {
            return encoded;
        }

        const decoded = await this.decoder.decodePaginationAsync(encoded, options);

        if (!decoded) {
            return null;
        }

        this.visitor.reset();

        return this.runSerializer(this.visitor.visitPagination(decoded));
    }

    encodeRelations(input: IRelations, options: ParseParameterOptions = {}) {
        this.visitor.reset();

        const encoded = this.runSerializer(this.visitor.visitRelations(input));

        if (encoded === null || !isSchemaAware(options)) {
            return encoded;
        }

        const decoded = this.decoder.decodeRelations(encoded, options);

        if (!decoded) {
            return null;
        }

        this.visitor.reset();

        return this.runSerializer(this.visitor.visitRelations(decoded));
    }

    async encodeRelationsAsync(
        input: IRelations,
        options: ParseParameterOptions = {},
    ) : Promise<string | null> {
        this.visitor.reset();

        const encoded = this.runSerializer(this.visitor.visitRelations(input));

        if (encoded === null || !isSchemaAware(options)) {
            return encoded;
        }

        const decoded = await this.decoder.decodeRelationsAsync(encoded, options);

        if (!decoded) {
            return null;
        }

        this.visitor.reset();

        return this.runSerializer(this.visitor.visitRelations(decoded));
    }

    encodeSorts(input: ISorts, options: ParseParameterOptions = {}) {
        this.visitor.reset();

        const encoded = this.runSerializer(this.visitor.visitSorts(input));

        if (encoded === null || !isSchemaAware(options)) {
            return encoded;
        }

        const decoded = this.decoder.decodeSorts(encoded, options);

        if (!decoded) {
            return null;
        }

        this.visitor.reset();

        return this.runSerializer(this.visitor.visitSorts(decoded));
    }

    async encodeSortsAsync(
        input: ISorts,
        options: ParseParameterOptions = {},
    ) : Promise<string | null> {
        this.visitor.reset();

        const encoded = this.runSerializer(this.visitor.visitSorts(input));

        if (encoded === null || !isSchemaAware(options)) {
            return encoded;
        }

        const decoded = await this.decoder.decodeSortsAsync(encoded, options);

        if (!decoded) {
            return null;
        }

        this.visitor.reset();

        return this.runSerializer(this.visitor.visitSorts(decoded));
    }

    /**
     * Groups and aggregates encode without a schema pass: they are
     * validated only together with the query whose grain they define
     * (fields and sorts depend on them), so only {@link encode} runs one.
     *
     * @param input
     */
    encodeGroups(input: IGroups) : string | null {
        this.visitor.reset();

        return this.runSerializer(this.visitor.visitGroups(input));
    }

    encodeAggregates(input: IAggregates) : string | null {
        this.visitor.reset();

        return this.runSerializer(this.visitor.visitAggregates(input));
    }

    /**
     * A visitor reset also happens *before* every encode call —
     * a failed (thrown) encode must not leak state into the next one.
     */
    protected runSerializer<T>(serializer: ISerializer<T>) : T {
        const output = serializer.serialize();

        serializer.reset();

        return output;
    }
}
