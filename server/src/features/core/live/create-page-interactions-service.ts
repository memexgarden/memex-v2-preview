import { FetchPageInteractionsService } from "../../page-interactions/services/fetch-page-interactions-service";
import type { PageInteractionsServiceInterface } from "../../page-interactions/services/types";
import { runBoundaryEffect } from "../utils/boundary-effect";

/** The save workflow and the PDF proxy call this Service through Promises. */
export function createPageInteractionsService(
  deps: ConstructorParameters<typeof FetchPageInteractionsService>[0],
): PageInteractionsServiceInterface {
  const service = new FetchPageInteractionsService(deps);
  return {
    fetchPdfSource: (params) => service.fetchPdfSource(params),
    fetchPublicUrlResponse: (params) => service.fetchPublicUrlResponse(params),
    fetchFeedCandidateResponse: (feedUrl, method) =>
      service.fetchFeedCandidateResponse(feedUrl, method),
    fetchFirecrawlWebContent: (url, options) =>
      runBoundaryEffect(service.fetchFirecrawlWebContentEffect(url, options)),
    fetchRedirectResponse: (url) => service.fetchRedirectResponse(url),
  };
}
