import { YoutubeFeedResolverService } from "@/features/tools/services/youtube-feed-resolver-service";
import type { YoutubeFeedResolverServiceInterface } from "@/features/tools/services/types";

export const createYoutubeFeedResolver =
  (): YoutubeFeedResolverServiceInterface =>
    new YoutubeFeedResolverService({
      fetch: globalThis.fetch.bind(globalThis),
    });
