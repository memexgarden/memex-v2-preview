import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    deleteVisitedSharedSearchLink,
    deleteVisitedSharedSearchLinkOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/delete-visited-shared-search-link.ts'

const handler = createFunctionHandler(
    deleteVisitedSharedSearchLinkOptions,
    deleteVisitedSharedSearchLink,
)

Deno.serve(handler)
