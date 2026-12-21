/// <reference lib="deno.ns" />
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  createView,
  createViewOptions,
} from "../_shared/vendored/server-src/features/views/functions/index.ts";

const handler = createFunctionHandler(createViewOptions, createView);

Deno.serve(handler);
