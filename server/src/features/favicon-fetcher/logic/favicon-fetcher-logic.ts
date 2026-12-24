import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import {
  fetchFaviconExhaustive,
  inferMimeTypeFromUrl,
  type FaviconFetchResult,
} from "~/features/core/utils/fetch-favicon";
import type { FaviconDiscoveryServiceInterface } from "@app/common/features/favicons/services/types";
import { base64ToBytes } from "@app/common/features/core/utils/blob-utils";
import { parse } from "tldjs";
import type {
  FetchFaviconInput,
  FetchFaviconOutput,
} from "@app/common/features/favicons/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";

const DISCOVERY_TIMEOUT_MS = 10_000;

interface FaviconFetcherLogicProps {
  storage: FunctionHandlerDeps["storage"]["faviconFetcher"];
  discovery: FaviconDiscoveryServiceInterface;
  logger: FunctionHandlerDeps["services"]["logger"];
}

export class FaviconFetcherLogic extends Logic<
  FaviconFetcherLogicProps,
  Record<string, never>
> {
  constructor(deps: FaviconFetcherLogicProps) {
    super({ deps, initialState: {} });
  }

  fetch(params: FetchFaviconInput): Effect.Effect<FetchFaviconOutput> {
    const parsed = parse(params.domain);
    const rootDomain = parsed.domain || params.domain;
    return Effect.gen({ self: this }, function* () {
      const { favicon_url, faviconData } = yield* fetchFaviconExhaustive({
        discovery: this.deps.discovery,
        domain: rootDomain,
        timeoutMs: DISCOVERY_TIMEOUT_MS,
      });
      if (!faviconData || !favicon_url) {
        return { status: "not-found" as const, domain: rootDomain };
      }
      const icon = yield* Effect.try({
        try: () => ({
          favicon_url,
          mimeType: inferMimeTypeFromUrl(favicon_url) ?? "image/png",
          data: base64ToBytes(faviconData),
        }),
        catch: (error) => error,
      });
      yield* Effect.uninterruptible(
        Effect.tryPromise({
          try: () => this.deps.storage.saveFavicon(params.domain, icon),
          catch: (error) => error,
        }),
      );
      return { domain: rootDomain, status: "success" as const, ...icon };
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          this.deps.logger.warn("Error fetching favicon", {
            rootDomain,
            error,
          });
          return { domain: rootDomain, status: "error" as const };
        }),
      ),
    );
  }
}
