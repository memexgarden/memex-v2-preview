/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    streamSearch,
    streamSearchOptions,
} from '../_shared/vendored/server-src/features/search/functions/stream-search.ts'

const handler = createFunctionHandler(streamSearchOptions, streamSearch)

Deno.serve(handler)
