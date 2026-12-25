import type { Effect } from "effect";
import type {
  FetchRasterImageEffect,
  ImagesFetchedAsset,
} from "../../images/services/types";
import type { DirectFacebookServiceInterface } from "../types";

export class FacebookService implements DirectFacebookServiceInterface {
  constructor(
    private readonly deps: { fetchRasterImage: FetchRasterImageEffect },
  ) {}

  fetchRemoteAsset(
    sourceUrl: string,
  ): Effect.Effect<ImagesFetchedAsset, unknown> {
    return this.deps.fetchRasterImage(sourceUrl, {
      failureMessage: "Failed to fetch remote asset",
      headers: {
        Accept:
          "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        Referer: "https://www.facebook.com/",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
      },
    });
  }
}
