/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    syncMobilePurchase,
    syncMobilePurchaseOptions,
} from '../_shared/vendored/server-src/features/entitlements/functions/sync-mobile-purchase.ts'

const handler = createFunctionHandler(
    syncMobilePurchaseOptions,
    syncMobilePurchase,
)

Deno.serve(handler)
