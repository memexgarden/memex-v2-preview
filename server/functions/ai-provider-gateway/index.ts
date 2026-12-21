/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    aiProviderGateway,
    aiProviderGatewayOptions,
} from '../_shared/vendored/server-src/features/ai-billing/functions/ai-provider-gateway.ts'

const handler = createFunctionHandler(
    aiProviderGatewayOptions,
    aiProviderGateway,
)

Deno.serve(handler)
