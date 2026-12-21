/// <reference lib="deno.ns" />
import { Buffer } from 'node:buffer'
if (globalThis.Buffer === undefined) {
    globalThis.Buffer = Buffer
}
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    createBillingPortal,
    createBillingPortalOptions,
} from '../_shared/vendored/server-src/features/entitlements/functions/create-billing-portal.ts'

const handler = createFunctionHandler(
    createBillingPortalOptions,
    createBillingPortal,
)

Deno.serve(handler)
