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

function getWebsiteImageUrl(params: { url: string; websiteUrl: string }) {
  const websiteUrl = new URL(params.websiteUrl);
  const url = new URL(params.url, websiteUrl);
  if (
    url.origin !== websiteUrl.origin ||
    !isWebsitePublicImagePath(url.pathname)
  ) {
    throw new Error("Unsupported marketing image URL");
  }
  return url.href;
}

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
    return runCacheRead(
      Effect.try({
        try: () => getWebsiteImageUrl(params),
        catch: (error) => error,
      }).pipe(Effect.flatMap((url) => this.downloadEffect(url))),
      options?.signal,
    );
  }

  private downloadEffect(
    url: string,
  ): Effect.Effect<{ bytesBase64: string; mimeType: string }, unknown> {
    return Effect.gen({ self: this }, function* () {
      const response = yield* this.deps.images.fetchImage(url);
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
