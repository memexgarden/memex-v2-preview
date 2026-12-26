import { Effect } from "effect";
import { shouldResolveTikTokShortUrl } from "./should-resolve-tik-tok-short-url";
import type { PageInteractionsServiceInterface } from "../services/types";

export function resolveTikTokSourceUrl(
  url: string,
  service: PageInteractionsServiceInterface,
): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    if (!shouldResolveTikTokShortUrl(url)) {
      return url;
    }

    const response = yield* service.fetchRedirectResponse(url);
    const finalUrl = response.url?.trim();
    return finalUrl?.length ? finalUrl : url;
  });
}
