/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    authenticatedModelBillingOptions,
    getOpenRouterCredentialStatus,
} from '../_shared/vendored/server-src/features/ai-billing/functions/model-billing.ts'

Deno.serve(
    createFunctionHandler(
        authenticatedModelBillingOptions,
        getOpenRouterCredentialStatus,
    ),
)
