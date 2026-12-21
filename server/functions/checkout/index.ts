/// <reference lib="deno.ns" />
import { Buffer } from "node:buffer";
if (globalThis.Buffer === undefined) {
  globalThis.Buffer = Buffer;
}
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  checkout,
  checkoutOptions,
} from "../_shared/vendored/server-src/features/entitlements/functions/checkout.ts";

const handler = createFunctionHandler(checkoutOptions, checkout);

Deno.serve(handler);
