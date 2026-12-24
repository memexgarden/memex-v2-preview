import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { arrayBufferToBase64 } from "@app/common/features/core/utils/blob-utils";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import type { MarketingImageServiceInterface } from "../types";

interface MarketingImageBackgroundLogicDeps {
  images: MarketingImageServiceInterface;
}

const isWebsitePublicImagePath = (pathname: string): boolean =>
  pathname.startsWith("/public/files/images/") ||
  pathname.startsWith("/files/images/") ||
  pathname.startsWith("/images/");

export class MarketingImageBackgroundLogic extends Logic<
  MarketingImageBackgroundLogicDeps,
  Record<string, never>
> {
  constructor(deps: MarketingImageBackgroundLogicDeps) {
    super({ deps, initialState: {} });
  }

  fetchImage(
    params: { url: string; websiteUrl: string },
    options?: { signal?: AbortSignal },
  ): Promise<{ bytesBase64: string; mimeType: string }> {
    return runCacheRead(this.fetchImageEffect(params), options?.signal);
  }

  private fetchImageEffect(params: {
    url: string;
    websiteUrl: string;
  }): Effect.Effect<{ bytesBase64: string; mimeType: string }, unknown> {
    return Effect.gen({ self: this }, function* () {
      const imageUrl = yield* Effect.try({
        try: () => {
          const websiteUrl = new URL(params.websiteUrl);
          const url = new URL(params.url, websiteUrl);
          if (
            url.origin !== websiteUrl.origin ||
            !isWebsitePublicImagePath(url.pathname)
          ) {
            throw new Error("Unsupported marketing image URL");
          }
          return url;
        },
        catch: (error) => error,
      });

      // One signal for the request and its body, so a stop ends both.
      const signal = yield* Effect.abortSignal;
      const response = yield* cacheRead(() =>
        this.deps.images.fetchImage(imageUrl.href, signal),
      );
      if (!response.ok) {
        return yield* Effect.fail(
          new Error(`Unable to fetch marketing image: ${response.status}`),
        );
      }

      const mimeType =
        response.headers.get("content-type")?.split(";")[0] ??
        "application/octet-stream";
      if (!mimeType.startsWith("image/")) {
        return yield* Effect.fail(
          new Error(`Unsupported marketing image MIME type: ${mimeType}`),
        );
      }

      const bytes = yield* cacheRead(() => response.arrayBuffer());
      return { bytesBase64: arrayBufferToBase64(bytes), mimeType };
    }).pipe(Effect.scoped);
  }
}
