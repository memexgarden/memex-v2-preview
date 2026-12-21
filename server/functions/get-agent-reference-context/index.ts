/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    getAgentReferenceContext,
    getAgentReferenceContextOptions,
} from '../_shared/vendored/server-src/features/page-interactions/functions/get-agent-reference-context.ts'

const handler = createFunctionHandler(
    getAgentReferenceContextOptions,
    getAgentReferenceContext,
)

Deno.serve(handler)
