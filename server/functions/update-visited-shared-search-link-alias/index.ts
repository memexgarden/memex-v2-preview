import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    updateVisitedSharedSearchLinkAlias,
    updateVisitedSharedSearchLinkAliasOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/update-visited-shared-search-link-alias.ts'

const handler = createFunctionHandler(
    updateVisitedSharedSearchLinkAliasOptions,
    updateVisitedSharedSearchLinkAlias,
)

Deno.serve(handler)
