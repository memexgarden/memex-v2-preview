/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    createSharedSearchScope,
    createSharedSearchScopeOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/create-shared-search-scope.ts'

const handler = createFunctionHandler(
    createSharedSearchScopeOptions,
    createSharedSearchScope,
)

Deno.serve(handler)
