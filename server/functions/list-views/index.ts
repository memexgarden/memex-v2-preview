/// <reference lib="deno.ns" />
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  listViews,
  listViewsOptions,
} from "../_shared/vendored/server-src/features/views/functions/index.ts";

const handler = createFunctionHandler(listViewsOptions, listViews);

Deno.serve(handler);
