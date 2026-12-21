/// <reference lib="deno.ns" />
import { Buffer } from 'node:buffer'
if (globalThis.Buffer === undefined) {
    globalThis.Buffer = Buffer
}
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    updateUserProfile,
    updateUserProfileOptions,
} from '../_shared/vendored/server-src/features/users/functions/update-user-profile.ts'

const handler = createFunctionHandler(
    updateUserProfileOptions,
    updateUserProfile,
)

Deno.serve(handler)
