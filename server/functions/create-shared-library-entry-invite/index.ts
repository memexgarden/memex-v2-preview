import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    createSharedLibraryEntryInvite,
    createSharedLibraryEntryInviteOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/create-shared-library-entry-invite.ts'

const handler = createFunctionHandler(
    createSharedLibraryEntryInviteOptions,
    createSharedLibraryEntryInvite,
)

Deno.serve(handler)
