import type { FetchedSocialContent } from "@app/common/features/content-api/types";
import type { Effect } from "effect";

export interface ContentFetchStorageInterface {
  save(
    userId: string,
    content: Omit<FetchedSocialContent, "storage">,
  ): Effect.Effect<FetchedSocialContent, Error>;
}
