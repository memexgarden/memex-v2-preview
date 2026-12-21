/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    twitterBotWebhook,
    twitterBotWebhookOptions,
} from '../_shared/vendored/server-src/features/twitter-bot/functions/twitter-bot-webhook.ts'

const handler = createFunctionHandler(
    twitterBotWebhookOptions,
    twitterBotWebhook,
)

Deno.serve(handler)
