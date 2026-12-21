/// <reference lib="deno.ns" />
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  xSyncWebhook,
  xSyncWebhookOptions,
} from "../_shared/vendored/server-src/features/x-sync/functions/index.ts";

const handler = createFunctionHandler(xSyncWebhookOptions, xSyncWebhook);

Deno.serve(handler);
