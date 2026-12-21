/// <reference lib="deno.ns" />
import { Buffer } from "node:buffer";
if (globalThis.Buffer === undefined) {
  globalThis.Buffer = Buffer;
}
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  openCheckoutLink,
  openCheckoutLinkOptions,
} from "../_shared/vendored/server-src/features/entitlements/functions/open-checkout-link.ts";

const handler = createFunctionHandler(
  openCheckoutLinkOptions,
  openCheckoutLink,
);

Deno.serve(handler);
