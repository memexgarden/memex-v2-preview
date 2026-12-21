/// <reference lib="deno.ns" />
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  manageXSync,
  manageXSyncOptions,
} from "../_shared/vendored/server-src/features/x-sync/functions/index.ts";

const handler = createFunctionHandler(manageXSyncOptions, manageXSync);

Deno.serve(handler);
