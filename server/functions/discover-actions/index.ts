/// <reference lib="deno.ns" />
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  discoverActions,
  discoverActionsOptions,
} from "../_shared/vendored/server-src/features/agent-actions/functions/discover-actions.ts";

const handler = createFunctionHandler(discoverActionsOptions, discoverActions);

Deno.serve(handler);
