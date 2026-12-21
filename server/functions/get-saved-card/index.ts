/// <reference lib="deno.ns" />
import { Buffer } from "node:buffer";
if (globalThis.Buffer === undefined) {
  globalThis.Buffer = Buffer;
}
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  getSavedCard,
  getSavedCardOptions,
} from "../_shared/vendored/server-src/features/entitlements/functions/get-saved-card.ts";

const handler = createFunctionHandler(getSavedCardOptions, getSavedCard);

Deno.serve(handler);
