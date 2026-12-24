import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { ImageMediaEntry } from "@app/common/features/page-interactions/types";
import type { BackendLogicProps } from "../../core/logic/types";
import { attempt } from "../../core/utils/attempt";
import type { RedditRemoteAsset } from "../types";
import {
  getRedditMediaAssetPath,
  getRedditVideoAssetPath,
} from "../utils/media-assets";
import type { RedditStorageInterface } from "../storage/types";

type RedditMediaLogicDeps = BackendLogicProps<never, "reddit"> & {
  storage: { reddit: Pick<RedditStorageInterface, "uploadMediaAsset"> };
};

export class RedditMediaLogic extends Logic<
  RedditMediaLogicDeps,
  Record<string, never>
> {
  constructor(deps: RedditMediaLogicDeps) {
    super({ deps, initialState: {} });
  }

  uploadRedditImageAsset({
    media,
  }: {
    media: ImageMediaEntry;
  }): Effect.Effect<RedditRemoteAsset, unknown> {
    if (!media.asset_id?.trim()) {
      return Effect.fail(new Error("Reddit image asset_id is required"));
    }
    if (!media.original_url?.trim()) {
      return Effect.fail(new Error("Reddit image original_url is required"));
    }
    return this.copyAsset(
      media.original_url,
      getRedditMediaAssetPath(media.asset_id),
    );
  }

  uploadRedditVideoAsset(params: {
    assetId: string;
    sourceUrl: string;
  }): Effect.Effect<RedditRemoteAsset, unknown> {
    return this.copyAsset(
      params.sourceUrl,
      getRedditVideoAssetPath(params.assetId),
    );
  }

  private copyAsset(
    sourceUrl: string,
    assetPath: string,
  ): Effect.Effect<RedditRemoteAsset, unknown> {
    const { services, storage } = this.deps;
    return attempt(() => services.reddit.fetchRemoteAsset(sourceUrl)).pipe(
      Effect.tap(({ bytes, contentType }) =>
        Effect.uninterruptible(
          attempt(() =>
            storage.reddit.uploadMediaAsset({ assetPath, bytes, contentType }),
          ),
        ),
      ),
    );
  }
}

/** The Promise contract of the asset uploads. */
export type RedditMediaWorkflow = {
  uploadRedditImageAsset(params: {
    media: ImageMediaEntry;
  }): Promise<RedditRemoteAsset>;
  uploadRedditVideoAsset(params: {
    assetId: string;
    sourceUrl: string;
  }): Promise<RedditRemoteAsset>;
};
