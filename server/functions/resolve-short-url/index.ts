import type { Effect } from "effect";
import {
  createFunctionHandler,
  type WrapperDeps,
  type WrapperOptions,
} from "../_shared/wrapper.ts";
import {
  ShortUrlResolverLogic,
  type ResolveShortUrlInput,
  type ResolveShortUrlOutput,
} from "./logic.ts";

const resolveShortUrlOptions: WrapperOptions = {
  requiresAuth: true,
  cancelOnDisconnect: true,
};

function resolveShortUrl(
  input: ResolveShortUrlInput,
  deps: WrapperDeps,
): Effect.Effect<ResolveShortUrlOutput, unknown> {
  return new ShortUrlResolverLogic(deps.services.safeOutboundRequests).execute(
    input,
  );
}

const handler = createFunctionHandler(resolveShortUrlOptions, resolveShortUrl);

export default handler;
