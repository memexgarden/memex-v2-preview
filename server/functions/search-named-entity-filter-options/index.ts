/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    searchNamedEntityFilterOptions,
    searchNamedEntityFilterOptionsOptions,
} from '../_shared/vendored/server-src/features/named-entities/functions/search-named-entity-filter-options.ts'

const handler = createFunctionHandler(
    searchNamedEntityFilterOptionsOptions,
    searchNamedEntityFilterOptions,
)

Deno.serve(handler)
