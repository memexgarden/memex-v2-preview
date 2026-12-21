/// <reference lib="deno.ns" />
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  addContentToView,
  addContentToViewOptions,
} from "../_shared/vendored/server-src/features/views/functions/index.ts";

const handler = createFunctionHandler(
  addContentToViewOptions,
  addContentToView,
);

Deno.serve(handler);
