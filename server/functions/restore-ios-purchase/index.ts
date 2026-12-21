/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    restoreIOSPurchase,
    restoreIOSPurchaseOptions,
} from '../_shared/vendored/server-src/features/entitlements/functions/restore-ios-purchase.ts'

const handler = createFunctionHandler(
    restoreIOSPurchaseOptions,
    restoreIOSPurchase,
)

Deno.serve(handler)
