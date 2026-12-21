/// <reference lib="deno.ns" />
import { createFunctionHandler } from "../_shared/wrapper.ts";
import {
  emojiDataProxy,
  emojiDataProxyOptions,
} from "../_shared/vendored/server-src/features/emoji-data/functions/proxy.ts";

const handler = createFunctionHandler(emojiDataProxyOptions, emojiDataProxy);

Deno.serve(handler);
