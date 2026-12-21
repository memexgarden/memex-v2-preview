/// <reference lib="deno.ns" />
import { Buffer } from "node:buffer";
if (globalThis.Buffer === undefined) {
  globalThis.Buffer = Buffer;
}
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  uploadImage,
  uploadImageOptions,
} from "../_shared/vendored/server-src/features/images/functions/upload-image.ts";

const handler = createFunctionHandler(uploadImageOptions, uploadImage);

Deno.serve(handler);
