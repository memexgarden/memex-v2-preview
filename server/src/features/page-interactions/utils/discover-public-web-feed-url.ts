import { Effect } from "effect";
import {
  buildPublicWebFeedCandidateUrls,
  isRssOrAtomFeedXml,
} from "./save-content-entity-shared";

import { fetchFeedCandidateXml } from "./fetch-feed-candidate-xml";
import type { PageInteractionsServiceInterface } from "../services/types";

export function discoverPublicWebFeedUrl(
  pageUrl: string,
  service: PageInteractionsServiceInterface,
): Effect.Effect<string | null, unknown> {
  return Effect.gen(function* () {
    for (const candidateUrl of buildPublicWebFeedCandidateUrls(pageUrl)) {
      const xml = yield* fetchFeedCandidateXml(candidateUrl, service);
      if (xml && isRssOrAtomFeedXml(xml)) {
        return candidateUrl;
      }
    }

    return null;
  });
}
