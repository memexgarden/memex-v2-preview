import { Effect } from "effect";
import type { PageInteractionsServiceInterface } from "../services/types";

export function fetchFeedCandidateXml(
  feedUrl: string,
  service: PageInteractionsServiceInterface,
): Effect.Effect<string | null> {
  const request = (method: "HEAD" | "GET") =>
    service
      .fetchFeedCandidate(feedUrl, method)
      .pipe(Effect.orElseSucceed(() => null));
  return Effect.gen(function* () {
    const head = yield* request("HEAD");
    if (head && !head.ok && head.status !== 403 && head.status !== 405) {
      return null;
    }

    const response = yield* request("GET");
    return response?.ok ? response.text : null;
  });
}
