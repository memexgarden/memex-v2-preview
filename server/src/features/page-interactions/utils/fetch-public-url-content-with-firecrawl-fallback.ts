import { Effect } from "effect";
import type {
  FetchedPublicUrlContent,
  WebFetchFailedError,
} from "./save-content-entity-shared";

import type { PageInteractionsServiceInterface } from "../services/types";

/**
 * Retrieves the page through Firecrawl after the origin copy failed. Firecrawl
 * is paid, so it runs only when the origin failure allows a provider fallback;
 * otherwise the origin failure is the result. A Firecrawl failure stays as is.
 */
export function fetchPublicUrlContentWithFirecrawlFallback({
  url,
  service,
  originError,
  validateContent,
}: {
  url: string;
  service: PageInteractionsServiceInterface;
  originError: WebFetchFailedError;
  validateContent: (
    content: FetchedPublicUrlContent,
  ) => Effect.Effect<FetchedPublicUrlContent, unknown>;
}): Effect.Effect<FetchedPublicUrlContent, unknown> {
  return Effect.gen(function* () {
    if (!originError.providerFallbackEligible) {
      return yield* Effect.fail(originError);
    }

    const content = yield* service.fetchFirecrawlWebContentEffect(url);
    return yield* validateContent(content);
  });
}
