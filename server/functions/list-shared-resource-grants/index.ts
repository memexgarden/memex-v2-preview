import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    listSharedResourceGrants,
    listSharedResourceGrantsOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/list-shared-resource-grants.ts'

const handler = createFunctionHandler(
    listSharedResourceGrantsOptions,
    listSharedResourceGrants,
)

Deno.serve(handler)
