import { fetchRemoteRasterImage } from "../../images/services/remote-image-service";
import type { SafeOutboundRequestServiceInterface } from "../../core/services/types";
import type { TiktokServiceInterface } from "../types";

export type { TiktokServiceInterface } from "../types";

const TIKTOK_SUBTITLE_MAX_BYTES = 5 * 1024 * 1024;
const TIKTOK_SUBTITLE_TIMEOUT_MS = 15_000;

export class TiktokService implements TiktokServiceInterface {
  constructor(
    private readonly deps: { outbound: SafeOutboundRequestServiceInterface },
  ) {}

  async fetchPostDetail(_videoId: string): Promise<unknown> {
    throw new Error(
      "TikTok social acquisition must be supplied by the configured social-provider adapter",
    );
  }

  async fetchRemoteAsset(sourceUrl: string): Promise<{
    bytes: Uint8Array;
    contentType: string;
  }> {
    return fetchRemoteRasterImage(this.deps.outbound, sourceUrl, {
      failureMessage: "Failed to fetch remote asset",
    });
  }

  async fetchSubtitle(subtitleUrl: string): Promise<string> {
    const { status, body } = await this.deps.outbound.fetchText(subtitleUrl, {
      allowedProtocols: ["http:", "https:"],
      maxResponseBytes: TIKTOK_SUBTITLE_MAX_BYTES,
      timeoutMs: TIKTOK_SUBTITLE_TIMEOUT_MS,
    });
    if (status < 200 || status >= 300) {
      throw new Error(
        `Failed to fetch TikTok subtitle transcript (status ${status})`,
      );
    }
    return body;
  }
}
