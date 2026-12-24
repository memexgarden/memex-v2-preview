import { expect, it } from "vitest";
import {
  createEnrichmentWorld,
  failOnce,
  FAILED_ONCE,
  HAS_ASSET,
  PATCH,
  refuse,
} from "../../social-content/utils/test-enrichment-workflow";

const post = {
  id: "row-1",
  type: "instagram",
  external_id: "short1",
  user_id: "owner",
  metadata: {
    caption: "A post",
    author_handle: "author",
    media: [
      {
        type: "image",
        asset_id: "image-1",
        original_url: "https://img.example/1.png",
      },
      {
        type: "video",
        original_url: "https://video.example/1.mp4",
        transcript: { en: [{ text: "Hello", offset: 0, duration: 1 }] },
      },
    ],
  },
};

const profile = {
  id: "row-1",
  type: "instagramProfile",
  external_id: "author",
  user_id: "owner",
  metadata: {
    author_name: "Author",
    description: "A profile",
    media: [
      {
        type: "avatar",
        asset_id: "avatars/author",
        original_url: "https://img.example/author.png",
      },
    ],
  },
};

const createWorld = (
  row: typeof post | typeof profile,
  answers: Record<string, unknown> = {},
) =>
  createEnrichmentWorld({
    "storage.instagram.getContentEntity": row,
    "storage.instagram.uploadImageAsset": undefined,
    "services.instagram.fetchRemoteAsset": {
      bytes: "bytes",
      contentType: "image/png",
    },
    "sharingRuntimeWorkflow.saveContentEntity": { entity: { id: "profile-1" } },
    ...answers,
  });

it("describes the images, stores them and adds the summary", async () => {
  const world = createWorld(post);

  const [required, background] = await world.enrich("enrichInstagramContent");

  expect(required).toMatchObject({
    status: "fulfilled",
    value: { success: true, updated: true, entity: { id: "row-1" } },
  });
  expect(background).toMatchObject({ value: { success: true, updated: true } });
  expect(world.patches()).toMatchObject([
    {
      profile_content_id: "profile-1",
      media: [{ description: "A paid description" }, { type: "video" }],
    },
    {
      media: [
        { description: "A paid description" },
        { summary: { en: "A paid summary" } },
      ],
    },
  ]);
  expect(world.inputs("storage.instagram.uploadImageAsset")).toEqual([
    {
      assetPath: "global/image-1",
      bytes: "bytes",
      contentType: "image/png",
    },
  ]);
  expect(world.reports()).toEqual([]);
});

it("stores paid descriptions after a short failure of the database", async () => {
  for (const row of [post, profile]) {
    const world = createWorld(row, { [PATCH]: failOnce() });

    const [required] = await world.enrich("enrichInstagramContent");

    expect(required).toMatchObject({ status: "fulfilled" });
    expect(world.inputs("describeImage")).toHaveLength(1);
  }
});

it("stores paid descriptions when the assets cannot be checked", async () => {
  for (const row of [post, profile]) {
    const world = createWorld(row, { [HAS_ASSET]: refuse("no asset check") });

    const [required] = await world.enrich("enrichInstagramContent");

    expect(required).toMatchObject({
      status: "fulfilled",
      value: {
        recoverableError: {
          message: expect.stringContaining("no asset check"),
        },
      },
    });
    expect(world.patches()[0]).toMatchObject({
      media: expect.arrayContaining([
        expect.objectContaining({ description: "A paid description" }),
      ]),
    });
    expect(world.reports()).toEqual([
      `async-enrichment:${row.type}:upload-image`,
    ]);
  }
});

it("fails one time when the results cannot be stored", async () => {
  const world = createWorld(post, { [PATCH]: refuse("no write") });

  expect(await world.enrich("enrichInstagramContent")).toMatchObject(
    FAILED_ONCE,
  );
  expect(world.names()).not.toContain(
    "contentSummaryWorkflow.summarizeForIndexing",
  );
});
