/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    listVisitedSharedSearchLinks,
    listVisitedSharedSearchLinksOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/list-visited-shared-search-links.ts'

const handler = createFunctionHandler(
    listVisitedSharedSearchLinksOptions,
    listVisitedSharedSearchLinks,
)

Deno.serve(handler)
