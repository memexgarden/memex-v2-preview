import type {
  FetchFaviconInput,
  FetchFaviconOutput,
} from "@app/common/features/favicons/types";
import { runHandlerEffect } from "../../core/handlers/handler-effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export async function fetchFavicon(
  params: FetchFaviconInput,
  deps: FunctionHandlerDeps,
): Promise<FetchFaviconOutput> {
  const favicons = await deps.faviconWorkflow.createLogic(deps);
  return runHandlerEffect(favicons.fetch(params), deps.request);
}

export const fetchFaviconOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};
