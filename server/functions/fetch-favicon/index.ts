/// <reference lib="deno.ns" />
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  fetchFavicon,
  fetchFaviconOptions,
} from "../_shared/vendored/server-src/features/favicon-fetcher/functions/index.ts";

const handler = createFunctionHandler(fetchFaviconOptions, fetchFavicon);

Deno.serve(handler);
