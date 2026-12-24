import { Effect } from "effect";
import type { FetchRasterImage } from "../../images/services/types";
import type { SafeOutboundRequestServiceInterface } from "../../core/services/types";
import type { DirectTiktokServiceInterface } from "../types";

const TIKTOK_SUBTITLE_MAX_BYTES = 5 * 1024 * 1024;
const TIKTOK_SUBTITLE_TIMEOUT_MS = 15_000;

export class TiktokService implements DirectTiktokServiceInterface {
  constructor(
    private readonly deps: {
      outbound: SafeOutboundRequestServiceInterface;
      fetchRasterImage: FetchRasterImage;
    },
  ) {}

  async fetchRemoteAsset(sourceUrl: string): Promise<{
    bytes: Uint8Array;
    contentType: string;
  }> {
    return this.deps.fetchRasterImage(sourceUrl, {
      failureMessage: "Failed to fetch remote asset",
    });
  }

  fetchSubtitleEffect(subtitleUrl: string): Effect.Effect<string, unknown> {
    return this.deps.outbound
      .fetchTextEffect(subtitleUrl, {
        allowedProtocols: ["http:", "https:"],
        maxResponseBytes: TIKTOK_SUBTITLE_MAX_BYTES,
        timeoutMs: TIKTOK_SUBTITLE_TIMEOUT_MS,
      })
      .pipe(
        Effect.flatMap(({ status, body }) =>
          status < 200 || status >= 300
            ? Effect.fail(
                new Error(
                  `Failed to fetch TikTok subtitle transcript (status ${status})`,
                ),
              )
            : Effect.succeed(body),
        ),
      );
  }
}
