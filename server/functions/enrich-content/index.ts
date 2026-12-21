/// <reference lib="deno.ns" />
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  enrichContent,
  enrichContentOptions,
} from "../_shared/vendored/server-src/features/content-enrichment/functions/enrich-content.ts";

const handler = createFunctionHandler(enrichContentOptions, enrichContent);

Deno.serve(handler);
