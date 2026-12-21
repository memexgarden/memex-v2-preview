/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    llmRequestNonStreaming,
    llmRequestNonStreamingOptions,
} from '../_shared/vendored/server-src/features/ai-chat/functions/chat.ts'

const handler = createFunctionHandler(
    llmRequestNonStreamingOptions,
    llmRequestNonStreaming,
)

Deno.serve(handler)
