import { expect, it } from "vitest";
import {
  createEnrichmentWorld,
  HAS_ASSET,
  PATCH,
  refuse,
} from "../../social-content/utils/test-enrichment-workflow";

const FETCH = "services.youtubeChannels.fetchChannelInfo";

const createWorld = (answers: Record<string, unknown> = {}) =>
  createEnrichmentWorld({
    "storage.youtube.getContentEntity": {
      id: "row-1",
      type: "youtubeChannel",
      external_id: "channel-1",
      metadata: {},
    },
    [FETCH]: {
      id: "channel-1",
      title: "Channel",
      avatar: [
        { url: "https://img.example/small.jpg", width: 1 },
        { url: "https://img.example/avatar.jpg", width: 9 },
      ],
      banner: [{ url: "https://img.example/banner.jpg" }],
    },
    // Both images are stored already.
    [HAS_ASSET]: true,
    ...answers,
  });

it("stores the channel data with its largest images", async () => {
  const world = createWorld();

  const [result] = await world.enrich("enrichYoutubeChannelContent");

  expect(result).toMatchObject({
    status: "fulfilled",
    value: { success: true, updated: true, message: undefined },
  });
  expect(world.patches()).toMatchObject([
    {
      title: "Channel",
      avatar_path: "avatars/youtube-channel/row-1",
      media: [
        { type: "avatar", original_url: "https://img.example/avatar.jpg" },
        { type: "banner", original_url: "https://img.example/banner.jpg" },
      ],
    },
  ]);
  expect(world.inputs(HAS_ASSET)).toHaveLength(2);
});

it("checks both images before it gives the failure of one", async () => {
  const world = createWorld({
    [HAS_ASSET]: ({ assetPath }: { assetPath: string }) => {
      if (assetPath.startsWith("avatars/")) throw new Error("no asset check");
      return true;
    },
  });

  await expect(world.enrich("enrichYoutubeChannelContent")).rejects.toThrow(
    "no asset check",
  );
  expect(world.inputs(HAS_ASSET)).toHaveLength(2);
  expect(world.inputs(PATCH)).toHaveLength(1);
});

it("does not store a channel that it cannot read", async () => {
  const world = createWorld({ [FETCH]: refuse("no channel") });

  await expect(world.enrich("enrichYoutubeChannelContent")).rejects.toThrow(
    "no channel",
  );
  expect(world.patches()).toEqual([]);
});
