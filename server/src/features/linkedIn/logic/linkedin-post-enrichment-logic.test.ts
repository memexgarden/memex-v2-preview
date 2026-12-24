import { expect, it } from "vitest";
import {
  createEnrichmentWorld,
  failOnce,
  FAILED_ONCE,
  HAS_ASSET,
  PATCH,
  refuse,
} from "../../social-content/utils/test-enrichment-workflow";

const TRANSCRIBE =
  "mediaEnrichmentWorkflow.transcribeMediaUrlCandidatesWithBilling";

const row = {
  id: "row-1",
  type: "linkedin",
  metadata: {
    author_handle: "author",
    author_avatar_url: "https://img.example/author.png",
    author_name: "Author",
    author_url: "https://www.linkedin.com/in/author",
    media: [
      { type: "image", original_url: "https://img.example/1.png" },
      {
        type: "image",
        asset_id: "image-2",
        original_url: "https://img.example/2.png",
      },
      { type: "video", original_url: "https://video.example/1.mp4" },
    ],
  },
};

const createWorld = (answers: Record<string, unknown> = {}) =>
  createEnrichmentWorld({
    "storage.linkedIn.getContentEntity": row,
    // The images are stored already.
    [HAS_ASSET]: true,
    [TRANSCRIBE]: async (input: {
      mapResult: (value: unknown) => unknown;
    }) => ({
      status: "success",
      usedUrl: "https://video.example/1.mp4",
      mappedResult: input.mapResult({
        segments: [{ text: "Hello", start: 0, end: 1 }],
      }),
    }),
    "sharingRuntimeWorkflow.saveContentEntity": { isNew: true },
    ...answers,
  });

it("describes and transcribes a post, then saves its author", async () => {
  const world = createWorld();

  const [required, background] = await world.enrich("enrichLinkedInContent");

  expect(required).toMatchObject({
    status: "fulfilled",
    value: { success: true, updated: true, message: undefined },
  });
  expect(background).toMatchObject({ value: { success: true, updated: true } });
  expect(world.patches()).toMatchObject([
    {
      media: [
        { asset_id: expect.any(String), description: "A paid description" },
        { asset_id: "image-2", description: "A paid description" },
        { transcript: { en: [{ text: "Hello" }] } },
      ],
    },
  ]);
  expect(world.inputs("sharingRuntimeWorkflow.saveContentEntity")).toHaveLength(
    1,
  );
  expect(world.reports()).toEqual([]);
});

it("stores paid results after a short failure of the database", async () => {
  const world = createWorld({ [PATCH]: failOnce() });

  const [required] = await world.enrich("enrichLinkedInContent");

  expect(required).toMatchObject({ status: "fulfilled" });
  expect(world.inputs(TRANSCRIBE)).toHaveLength(1);
});

it("keeps the paid results when one image cannot be checked", async () => {
  const world = createWorld({
    [HAS_ASSET]: ({ assetPath }: { assetPath: string }) => {
      if (assetPath.includes("image-2")) throw new Error("no asset check");
      return true;
    },
  });

  const [required] = await world.enrich("enrichLinkedInContent");

  expect(required).toMatchObject({
    status: "fulfilled",
    value: {
      recoverableError: { message: expect.stringContaining("media 1") },
    },
  });
  expect(world.patches()).toMatchObject([
    {
      media: [
        { description: "A paid description" },
        { asset_id: "image-2" },
        { transcript: { en: [{ text: "Hello" }] } },
      ],
    },
  ]);
  expect(world.reports()).toEqual([
    "async-enrichment:linkedin:download-linkedin-post-image",
  ]);
});

it("fails one time when the author cannot be saved", async () => {
  const world = createWorld({
    "sharingRuntimeWorkflow.saveContentEntity": refuse("no save"),
  });

  const [required, background] = await world.enrich("enrichLinkedInContent");

  expect(required).toMatchObject({ status: "fulfilled" });
  expect(background).toMatchObject({ status: "rejected" });
  expect(world.reports()).toEqual([]);
});

it("saves no author when the results cannot be stored", async () => {
  const world = createWorld({ [PATCH]: refuse("no write") });

  expect(await world.enrich("enrichLinkedInContent")).toMatchObject(
    FAILED_ONCE,
  );
  expect(world.names()).not.toContain(
    "sharingRuntimeWorkflow.saveContentEntity",
  );
});
