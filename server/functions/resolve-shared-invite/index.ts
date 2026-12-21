import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    resolveSharedInvite,
    resolveSharedInviteOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/resolve-shared-invite.ts'

const handler = createFunctionHandler(
    resolveSharedInviteOptions,
    resolveSharedInvite,
)

Deno.serve(handler)
