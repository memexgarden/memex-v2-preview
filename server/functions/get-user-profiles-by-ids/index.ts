/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    getUserProfilesByIds,
    getUserProfilesByIdsOptions,
} from '../_shared/vendored/server-src/features/users/functions/get-user-profiles-by-ids.ts'

const handler = createFunctionHandler(
    getUserProfilesByIdsOptions,
    getUserProfilesByIds,
)

Deno.serve(handler)
