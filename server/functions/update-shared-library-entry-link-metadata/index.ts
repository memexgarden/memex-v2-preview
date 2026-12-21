import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    updateSharedLibraryEntryLinkMetadata,
    updateSharedLibraryEntryLinkMetadataOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/update-shared-library-entry-link-metadata.ts'

const handler = createFunctionHandler(
    updateSharedLibraryEntryLinkMetadataOptions,
    updateSharedLibraryEntryLinkMetadata,
)

Deno.serve(handler)
