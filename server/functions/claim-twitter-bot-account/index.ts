/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    claimTwitterBotAccount,
    claimTwitterBotAccountOptions,
} from '../_shared/vendored/server-src/features/twitter-bot/functions/claim-twitter-bot-account.ts'

const handler = createFunctionHandler(
    claimTwitterBotAccountOptions,
    claimTwitterBotAccount,
)

Deno.serve(handler)
