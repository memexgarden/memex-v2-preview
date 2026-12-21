/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    manageOpenRouterKey,
    manageOpenRouterKeyOptions,
} from '../_shared/vendored/server-src/features/ai-chat/functions/manage-openrouter-key.ts'

const handler = createFunctionHandler(
    manageOpenRouterKeyOptions,
    manageOpenRouterKey,
)

Deno.serve(handler)
