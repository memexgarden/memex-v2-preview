import type {
  FetchFaviconInput,
  FetchFaviconOutput,
} from "@app/common/features/favicons/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export async function fetchFavicon(
  params: FetchFaviconInput,
  deps: FunctionHandlerDeps,
): Promise<FetchFaviconOutput> {
  const favicons = await deps.faviconWorkflow.createLogic(deps);
  return favicons.fetch(params, { signal: deps.request?.signal });
}

export const fetchFaviconOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};
