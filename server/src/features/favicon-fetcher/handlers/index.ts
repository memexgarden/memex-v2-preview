import type {
  FetchFaviconInput,
  FetchFaviconOutput,
} from "@app/common/features/favicons/backend/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { FaviconFetcherLogic } from "../logic/favicon-fetcher-logic";

export async function fetchFavicon(
  params: FetchFaviconInput,
  deps: FunctionHandlerDeps,
): Promise<FetchFaviconOutput> {
  return new FaviconFetcherLogic({
    storage: deps.storage.faviconFetcher,
    logger: deps.services.logger,
  }).fetch(params);
}

export const fetchFaviconOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};
