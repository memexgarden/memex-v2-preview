import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    deleteSharedResourceGrant,
    deleteSharedResourceGrantOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/delete-shared-resource-grant.ts'

const handler = createFunctionHandler(
    deleteSharedResourceGrantOptions,
    deleteSharedResourceGrant,
)

Deno.serve(handler)
