/// <reference lib="deno.ns" />
import { Buffer } from "node:buffer";
if (globalThis.Buffer === undefined) {
  globalThis.Buffer = Buffer;
}
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  fetchImageProxy,
  fetchImageProxyOptions,
} from "../_shared/vendored/server-src/features/images/functions/fetch-image-proxy.ts";

const handler = createFunctionHandler(fetchImageProxyOptions, fetchImageProxy);

Deno.serve(handler);
