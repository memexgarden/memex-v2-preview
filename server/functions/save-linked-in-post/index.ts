/// <reference lib="deno.ns" />
import { Buffer } from "node:buffer";
if (globalThis.Buffer === undefined) {
  globalThis.Buffer = Buffer;
}
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  saveLinkedInPost,
  saveLinkedInPostOptions,
} from "../_shared/vendored/server-src/features/linkedIn/functions/save-linked-post.ts";

const handler = createFunctionHandler(
  saveLinkedInPostOptions,
  saveLinkedInPost,
);

Deno.serve(handler);
