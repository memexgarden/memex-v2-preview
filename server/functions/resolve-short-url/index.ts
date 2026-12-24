import { runHandlerEffect } from "~/features/core/handlers/handler-effect.ts";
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
};

async function resolveShortUrl(
  input: ResolveShortUrlInput,
  deps: WrapperDeps,
): Promise<ResolveShortUrlOutput> {
  return runHandlerEffect(
    new ShortUrlResolverLogic(deps.services.safeOutboundRequests).execute(
      input,
    ),
    deps.request,
  );
}

const handler = createFunctionHandler(resolveShortUrlOptions, resolveShortUrl);

export default handler;
