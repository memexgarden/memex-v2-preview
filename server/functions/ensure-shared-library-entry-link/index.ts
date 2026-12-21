import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    ensureSharedLibraryEntryLink,
    ensureSharedLibraryEntryLinkOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/ensure-shared-library-entry-link.ts'

const handler = createFunctionHandler(
    ensureSharedLibraryEntryLinkOptions,
    ensureSharedLibraryEntryLink,
)

Deno.serve(handler)
