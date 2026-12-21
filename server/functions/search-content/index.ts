/// <reference lib="deno.ns" />
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  searchContentApi,
  searchContentApiOptions,
} from "../_shared/vendored/server-src/features/search/functions/search-content.ts";

const handler = createFunctionHandler(
  searchContentApiOptions,
  searchContentApi,
);

Deno.serve(handler);
