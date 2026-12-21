/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    fetchOpenRouterModels,
    fetchOpenRouterModelsOptions,
} from '../_shared/vendored/server-src/features/ai-chat/functions/fetch-openrouter-models.ts'

const handler = createFunctionHandler(
    fetchOpenRouterModelsOptions,
    fetchOpenRouterModels,
)

Deno.serve(handler)
