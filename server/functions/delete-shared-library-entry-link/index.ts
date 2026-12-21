import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    deleteSharedLibraryEntryLink,
    deleteSharedLibraryEntryLinkOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/delete-shared-library-entry-link.ts'

const handler = createFunctionHandler(
    deleteSharedLibraryEntryLinkOptions,
    deleteSharedLibraryEntryLink,
)

Deno.serve(handler)
