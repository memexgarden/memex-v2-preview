/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    revenueCatWebhook,
    revenueCatWebhookOptions,
} from '../_shared/vendored/server-src/features/entitlements/functions/revenuecat-webhook.ts'

const handler = createFunctionHandler(
    revenueCatWebhookOptions,
    revenueCatWebhook,
)

Deno.serve(handler)
