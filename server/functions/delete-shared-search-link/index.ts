/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    deleteSharedSearchLink,
    deleteSharedSearchLinkOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/delete-shared-search-link.ts'

const handler = createFunctionHandler(
    deleteSharedSearchLinkOptions,
    deleteSharedSearchLink,
)

Deno.serve(handler)
