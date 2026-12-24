import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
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

  async fetch(
    params: FetchFaviconInput,
    options?: { signal?: AbortSignal },
  ): Promise<FetchFaviconOutput> {
    return runBoundaryEffect(this.fetchEffect(params), options);
  }

  private fetchEffect(
    params: FetchFaviconInput,
  ): Effect.Effect<FetchFaviconOutput> {
    const parsed = parse(params.domain);
    const rootDomain = parsed.domain || params.domain;
    return Effect.gen({ self: this }, function* () {
      const { favicon_url, faviconData } = yield* this.discover(rootDomain);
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
          if (error instanceof Error && error.name === "AbortError") {
            this.deps.logger.warn("Favicon fetch timed out", {
              rootDomain,
              timeoutMs: DISCOVERY_TIMEOUT_MS,
            });
          } else {
            this.deps.logger.warn("Error fetching favicon", {
              rootDomain,
              error,
            });
          }
          return { domain: rootDomain, status: "error" as const };
        }),
      ),
    );
  }

  private discover(domain: string): Effect.Effect<FaviconFetchResult, unknown> {
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        const controller = new AbortController();
        const timeoutId = setTimeout(
          () => controller.abort(),
          DISCOVERY_TIMEOUT_MS,
        );
        return { controller, timeoutId };
      }),
      ({ controller }) =>
        Effect.tryPromise({
          try: () =>
            fetchFaviconExhaustive({
              discovery: this.deps.discovery,
              domain,
              signal: controller.signal,
            }),
          catch: (error) => error,
        }),
      ({ controller, timeoutId }) =>
        Effect.sync(() => {
          clearTimeout(timeoutId);
          controller.abort();
        }),
    );
  }
}
