/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    stripeWebhook,
    stripeWebhookOptions,
} from '../_shared/vendored/server-src/features/entitlements/functions/stripe-webhook.ts'

Deno.serve(createFunctionHandler(stripeWebhookOptions, stripeWebhook))
