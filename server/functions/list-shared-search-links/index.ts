/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    listSharedSearchLinks,
    listSharedSearchLinksOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/list-shared-search-links.ts'

const handler = createFunctionHandler(
    listSharedSearchLinksOptions,
    listSharedSearchLinks,
)

Deno.serve(handler)
