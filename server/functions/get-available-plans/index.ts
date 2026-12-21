/// <reference lib="deno.ns" />
import { Buffer } from 'node:buffer'
if (globalThis.Buffer === undefined) {
    globalThis.Buffer = Buffer
}
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    getAvailablePlans,
    getAvailablePlansOptions,
} from '../_shared/vendored/server-src/features/entitlements/functions/get-available-plans.ts'

const handler = createFunctionHandler(
    getAvailablePlansOptions,
    getAvailablePlans,
)

Deno.serve(handler)
