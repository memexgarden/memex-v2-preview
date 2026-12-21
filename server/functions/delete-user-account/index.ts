/// <reference lib="deno.ns" />
import { Buffer } from 'node:buffer'
if (globalThis.Buffer === undefined) {
    globalThis.Buffer = Buffer
}
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    deleteUserAccount,
    deleteUserAccountOptions,
} from '../_shared/vendored/server-src/features/users/functions/delete-account.ts'

const handler = createFunctionHandler(
    deleteUserAccountOptions,
    deleteUserAccount,
)

Deno.serve(handler)
