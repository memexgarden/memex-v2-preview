/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    processTwitterMention,
    processTwitterMentionOptions,
} from '../_shared/vendored/server-src/features/twitter-bot/functions/process-twitter-mention.ts'

const handler = createFunctionHandler(
    processTwitterMentionOptions,
    processTwitterMention,
)

Deno.serve(handler)
