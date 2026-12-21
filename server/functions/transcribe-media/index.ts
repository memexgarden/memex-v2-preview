/// <reference lib="deno.ns" />
import { Buffer } from "node:buffer";
if (globalThis.Buffer === undefined) {
  globalThis.Buffer = Buffer;
}
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  transcribeMedia,
  transcribeMediaOptions,
} from "../_shared/vendored/server-src/features/transcriptions/functions/index.ts";

const handler = createFunctionHandler(transcribeMediaOptions, transcribeMedia);

Deno.serve(handler);
