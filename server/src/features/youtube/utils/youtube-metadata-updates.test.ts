import { expect, it } from "vitest";
import { createRecordedDeps } from "../../social-content/utils/test-recorded-deps";
import {
  mergeYoutubeCompletionMetadata,
  persistYoutubeMetadataUpdates,
} from "./youtube-metadata-updates";
import { hasMissingYoutubeThumbnailDescription } from "./youtube-thumbnail-description";

const entity = { entityId: "row-1", youtubeId: "video-1", baseMetadata: {} };

it("writes nothing when there is no new metadata", async () => {
  const world = createRecordedDeps({ answers: {} });

  const updated = await persistYoutubeMetadataUpdates({
    ...entity,
    deps: world.deps,
    pendingUpdates: {},
  });

  expect(updated).toBe(false);
  expect(world.names()).toEqual([]);
});

it("restores a removed short as a short", async () => {
  const path = "storage.pageInteractions.patchContentEntityMetadata";
  const world = createRecordedDeps({
    answers: {
      [path]: () => {
        throw new Error("Content entity not found for id row-1");
      },
      "storage.youtube.upsertVideoContentEntity": undefined,
    },
  });

  await persistYoutubeMetadataUpdates({
    ...entity,
    deps: world.deps,
    contentType: "youtubeShorts",
    pendingUpdates: { title: "New" },
  });

  expect(world.inputs("storage.youtube.upsertVideoContentEntity")).toEqual([
    {
      id: "row-1",
      type: "youtubeShorts",
      externalId: "video-1",
      metadata: { title: "New" },
      lifecycleStatus: "enrichment-done",
    },
  ]);
});

it("keeps the summary of the base metadata", () => {
  const merged = mergeYoutubeCompletionMetadata({
    baseMetadata: { media: [{ type: "video", summary: { en: "Base" } }] },
    overlayMetadata: { media: [{ type: "video", summary: { en: "New" } }] },
  });

  expect(merged.media).toMatchObject([{ summary: { en: "Base" } }]);
});

it("needs a description only for a stored thumbnail", () => {
  const withThumbnail = (asset_id?: string) => ({
    media: [
      {
        type: "video" as const,
        thumbnail: {
          type: "image" as const,
          original_url: "https://img.example/1.jpg",
          asset_id,
        },
      },
    ],
  });

  expect(hasMissingYoutubeThumbnailDescription(withThumbnail("asset-1"))).toBe(
    true,
  );
  expect(hasMissingYoutubeThumbnailDescription(withThumbnail())).toBe(false);
});
