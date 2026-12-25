import type { Effect } from "effect";
import type { FetchRasterImageEffect } from "../../images/services/types";

import type { SocialRemoteImageAsset, SocialServiceInterface } from "../types";

const REMOTE_IMAGE_REQUEST_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
};

function normalizeSourceUrl(value: string): string {
  return value.startsWith("//") ? `https:${value}` : value;
}

export class SocialService implements SocialServiceInterface {
  constructor(
    private readonly deps: { fetchRasterImage: FetchRasterImageEffect },
  ) {}

  fetchRemoteImageAsset(
    sourceUrl: string,
  ): Effect.Effect<SocialRemoteImageAsset, unknown> {
    return this.deps.fetchRasterImage(normalizeSourceUrl(sourceUrl), {
      failureMessage: "Failed to fetch remote image asset",
      headers: REMOTE_IMAGE_REQUEST_HEADERS,
    });
  }
}
