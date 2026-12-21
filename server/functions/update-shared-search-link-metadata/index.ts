import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    updateSharedSearchLinkMetadata,
    updateSharedSearchLinkMetadataOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/update-shared-search-link-metadata.ts'

const handler = createFunctionHandler(
    updateSharedSearchLinkMetadataOptions,
    updateSharedSearchLinkMetadata,
)

Deno.serve(handler)
