import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    updateSharedLibraryEntryLinkPermission,
    updateSharedLibraryEntryLinkPermissionOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/update-shared-library-entry-link-permission.ts'

const handler = createFunctionHandler(
    updateSharedLibraryEntryLinkPermissionOptions,
    updateSharedLibraryEntryLinkPermission,
)

Deno.serve(handler)
