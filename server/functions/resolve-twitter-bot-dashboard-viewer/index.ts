/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    resolveTwitterBotDashboardViewerApi,
    resolveTwitterBotDashboardViewerApiOptions,
} from '../_shared/vendored/server-src/features/twitter-bot/functions/resolve-twitter-bot-dashboard-viewer.ts'

const handler = createFunctionHandler(
    resolveTwitterBotDashboardViewerApiOptions,
    resolveTwitterBotDashboardViewerApi,
)

Deno.serve(handler)
