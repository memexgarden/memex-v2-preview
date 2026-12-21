/// <reference lib="deno.ns" />
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  saveContentByUrl,
  saveContentByUrlOptions,
} from "../_shared/vendored/server-src/features/page-interactions/functions/save-content-by-url.ts";

const handler = createFunctionHandler(
  saveContentByUrlOptions,
  saveContentByUrl,
);

Deno.serve(handler);
