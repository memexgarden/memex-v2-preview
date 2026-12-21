/// <reference lib="deno.ns" />
import { Buffer } from "node:buffer";
if (globalThis.Buffer === undefined) {
  globalThis.Buffer = Buffer;
}
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  publicImage,
  publicImageOptions,
} from "../_shared/vendored/server-src/features/images/functions/public-image.ts";

const handler = createFunctionHandler(publicImageOptions, publicImage);

Deno.serve(handler);
