/// <reference lib="deno.ns" />
import { Buffer } from "node:buffer";
if (globalThis.Buffer === undefined) {
  globalThis.Buffer = Buffer;
}
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  uploadUserBanner,
  uploadUserBannerOptions,
} from "../_shared/vendored/server-src/features/users/functions/upload-user-banner.ts";

const handler = createFunctionHandler(
  uploadUserBannerOptions,
  uploadUserBanner,
);

Deno.serve(handler);
