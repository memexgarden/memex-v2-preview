/// <reference lib="deno.ns" />
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  joinView,
  joinViewOptions,
} from "../_shared/vendored/server-src/features/views/functions/index.ts";

const handler = createFunctionHandler(joinViewOptions, joinView);

Deno.serve(handler);
