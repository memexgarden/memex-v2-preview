/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    railwayDeploymentWebhook,
    railwayDeploymentWebhookOptions,
} from '../_shared/vendored/server-src/features/railway-monitoring/functions/railway-deployment-webhook.ts'

Deno.serve(
    createFunctionHandler(
        railwayDeploymentWebhookOptions,
        railwayDeploymentWebhook,
    ),
)
