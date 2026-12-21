/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    executeSharedSearch,
    executeSharedSearchOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/execute-shared-search.ts'

const handler = createFunctionHandler(
    executeSharedSearchOptions,
    executeSharedSearch,
)

Deno.serve(handler)
