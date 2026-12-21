import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    listSharedLibraryEntryLinks,
    listSharedLibraryEntryLinksOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/list-shared-library-entry-links.ts'

const handler = createFunctionHandler(
    listSharedLibraryEntryLinksOptions,
    listSharedLibraryEntryLinks,
)

Deno.serve(handler)
