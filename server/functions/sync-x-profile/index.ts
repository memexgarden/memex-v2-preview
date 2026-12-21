/// <reference lib="deno.ns" />
import { Buffer } from 'node:buffer'
if (globalThis.Buffer === undefined) {
    globalThis.Buffer = Buffer
}
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    syncXProfile,
    syncXProfileOptions,
} from '../_shared/vendored/server-src/features/users/functions/sync-x-profile.ts'

const handler = createFunctionHandler(syncXProfileOptions, syncXProfile)

Deno.serve(handler)
