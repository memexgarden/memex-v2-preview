/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    claimSharedResourceInvite,
    claimSharedResourceInviteOptions,
} from '../_shared/vendored/server-src/features/sharing/functions/claim-shared-resource-invite.ts'

const handler = createFunctionHandler(
    claimSharedResourceInviteOptions,
    claimSharedResourceInvite,
)

Deno.serve(handler)
