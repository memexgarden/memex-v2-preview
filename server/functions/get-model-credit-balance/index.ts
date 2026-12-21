/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    authenticatedModelBillingOptions,
    getModelCreditBalanceFunction,
} from '../_shared/vendored/server-src/features/ai-billing/functions/model-billing.ts'

Deno.serve(
    createFunctionHandler(
        authenticatedModelBillingOptions,
        getModelCreditBalanceFunction,
    ),
)
