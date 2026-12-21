/// <reference lib="deno.ns" />
import { Buffer } from "node:buffer";
if (globalThis.Buffer === undefined) {
  globalThis.Buffer = Buffer;
}
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  uploadUserAvatar,
  uploadUserAvatarOptions,
} from "../_shared/vendored/server-src/features/users/functions/upload-user-avatar.ts";

const handler = createFunctionHandler(
  uploadUserAvatarOptions,
  uploadUserAvatar,
);

Deno.serve(handler);
