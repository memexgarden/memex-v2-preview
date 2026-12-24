import { expect, it } from "vitest";
import {
  createEnrichmentWorld,
  HAS_ASSET,
  refuse,
} from "../../social-content/utils/test-enrichment-workflow";

const SAVE = "pageInteractionsRuntimeWorkflow.saveContentEntity";
const UPLOAD_AVATAR =
  "socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources";
const CHECK_ASSET = "socialProfileAssetsWorkflow.hasStoredImageAssetPath";

const createWorld = (answers: Record<string, unknown> = {}) =>
  createEnrichmentWorld({
    "storage.contentEnrichment.getContentEntity": {
      id: "row-1",
      type: "rumble",
      metadata: {
        author_url: "https://rumble.com/c/author",
        media: [
          {
            type: "video",
            thumbnail: {
              type: "image",
              original_url: "https://img.example/1.jpg",
            },
          },
        ],
      },
    },
    "storage.pageInteractions.getContentEntityByExternalId": null,
    "services.rumble.fetchChannel": {
      url: "https://rumble.com/c/author",
      channelPath: "c/author",
      title: "Author",
      avatarUrl: "https://img.example/author.jpg",
    },
    "mediaEnrichmentWorkflow.uploadRemoteImageWithRailwayFallback": undefined,
    [CHECK_ASSET]: false,
    [UPLOAD_AVATAR]: undefined,
    [SAVE]: { entity: { id: "channel-1" } },
    [HAS_ASSET]: false,
    ...answers,
  });

const isAvatar = ({ assetPath }: { assetPath: string }) =>
  assetPath.includes("channel-1");

it("stores the thumbnail and links the saved channel", async () => {
  const world = createWorld();

  const [result] = await world.enrich("enrichRumbleContent");

  expect(result).toMatchObject({
    status: "fulfilled",
    value: { success: true, updated: true },
  });
  expect(world.patches()).toMatchObject([
    {
      channel_content_id: "channel-1",
      media: [{ thumbnail: { asset_id: "row-1" } }],
    },
  ]);
  expect(world.inputs(UPLOAD_AVATAR)).toHaveLength(1);
  expect(world.reports()).toEqual([]);
});

it("saves the channel when the thumbnail cannot be checked", async () => {
  const world = createWorld({
    [CHECK_ASSET]: (input: { assetPath: string }) => {
      if (!isAvatar(input)) throw new Error("no asset check");
      return true;
    },
  });

  await world.enrich("enrichRumbleContent");

  expect(world.patches()).toMatchObject([{ channel_content_id: "channel-1" }]);
  expect(world.reports()).toEqual([
    "async-enrichment:rumble:download-rumble-thumbnail",
  ]);
});

it("does not call a saved channel lost when its avatar fails", async () => {
  const world = createWorld({
    [CHECK_ASSET]: (input: { assetPath: string }) => {
      if (isAvatar(input)) throw new Error("no asset check");
      return true;
    },
  });

  const [result] = await world.enrich("enrichRumbleContent");

  expect(result).toMatchObject({ value: { success: true, updated: true } });
  expect(result).not.toHaveProperty("value.message");
  expect(world.reports()).toEqual([
    "async-enrichment:rumbleChannel:download-rumble-channel-avatar",
  ]);
});

it("reports a channel that cannot be saved one time", async () => {
  const world = createWorld({ [SAVE]: refuse("no database") });

  const [result] = await world.enrich("enrichRumbleContent");

  expect(result).toMatchObject({
    value: { message: "Rumble channel could not be saved" },
  });
  expect(world.patches()).toMatchObject([{ media: [{}] }]);
  expect(world.reports()).toEqual([
    "async-enrichment:rumble:save-rumble-channel",
  ]);
});
