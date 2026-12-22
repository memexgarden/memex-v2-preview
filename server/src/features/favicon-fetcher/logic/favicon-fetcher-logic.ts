import { Logic } from "@app/common/features/core/logic/logic";
import {
  fetchFaviconExhaustive,
  inferMimeTypeFromUrl,
} from "~/features/core/utils/fetch-favicon";
import type { FaviconDiscoveryServiceInterface } from "@app/common/features/favicons/services/types";
import { base64ToBytes } from "@app/common/features/core/utils/blob-utils";
import { parse } from "tldjs";
import type {
  FetchFaviconInput,
  FetchFaviconOutput,
} from "@app/common/features/favicons/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";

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

  async fetch(params: FetchFaviconInput): Promise<FetchFaviconOutput> {
    const parsed = parse(params.domain);
    const rootDomain = parsed.domain || params.domain;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10_000);
      try {
        const { favicon_url, faviconData } = await fetchFaviconExhaustive({
          discovery: this.deps.discovery,
          domain: rootDomain,
          signal: controller.signal,
        });
        if (!faviconData || !favicon_url) {
          return { status: "not-found", domain: rootDomain };
        }
        const mimeType = inferMimeTypeFromUrl(favicon_url) ?? "image/png";
        const data = base64ToBytes(faviconData);
        await this.deps.storage.saveFavicon(params.domain, {
          favicon_url,
          mimeType,
          data,
        });
        return {
          domain: rootDomain,
          favicon_url,
          status: "success",
          mimeType,
          data,
        };
      } finally {
        clearTimeout(timeoutId);
      }
    } catch (error: unknown) {
      if (error instanceof Error && error.name === "AbortError") {
        this.deps.logger.warn("Favicon fetch timed out", {
          rootDomain,
          timeoutMs: 10_000,
        });
      } else {
        this.deps.logger.warn("Error fetching favicon", {
          rootDomain,
          error,
        });
      }
      return { domain: rootDomain, status: "error" };
    }
  }
}
