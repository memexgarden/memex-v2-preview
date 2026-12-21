/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    getSharedSearchScope,
    getSharedSearchScopeOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/get-shared-search-scope.ts'

const handler = createFunctionHandler(
    getSharedSearchScopeOptions,
    getSharedSearchScope,
)

Deno.serve(handler)
