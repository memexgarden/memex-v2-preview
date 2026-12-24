import { expect, it } from "vitest";
import {
  createEnrichmentWorld,
  failOnce,
  FAILED_ONCE,
  PATCH,
  refuse,
} from "../../social-content/utils/test-enrichment-workflow";

const DESCRIBE = "imageAnalysisWorkflow.analyzeRemoteImageForIndexing";
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);

const createWorld = (answers: Record<string, unknown> = {}) =>
  createEnrichmentWorld({
    "storage.images.getContentEntity": {
      id: "row-1",
      type: "image",
      user_id: null,
      metadata: { original_url: "https://img.example/1.png" },
    },
    "storage.images.uploadImageAsset": undefined,
    "services.images.fetchRemoteImageAsset": {
      bytes: PNG,
      contentType: "image/png",
    },
    [DESCRIBE]: "A paid description",
    ...answers,
  });

it("describes an image, then stores the file", async () => {
  const world = createWorld();

  const [required, background] = await world.enrich("enrichImageContent");

  expect(required).toMatchObject({
    status: "fulfilled",
    value: { updated: true, entity: { description: "A paid description" } },
  });
  expect(background).toMatchObject({ value: { success: true } });
  expect(world.patches()).toEqual([{ description: "A paid description" }]);
  expect(world.inputs("storage.images.uploadImageAsset")).toMatchObject([
    { storagePath: "images/content-images/row-1", contentType: "image/png" },
  ]);
});

it("stores a paid description after a short failure of the database", async () => {
  const world = createWorld({ [PATCH]: failOnce() });

  const [required] = await world.enrich("enrichImageContent");

  expect(required).toMatchObject({ status: "fulfilled" });
  expect(world.inputs(DESCRIBE)).toHaveLength(1);
});

it("fails one time when the description cannot be stored", async () => {
  const world = createWorld({ [PATCH]: refuse("no write") });

  expect(await world.enrich("enrichImageContent")).toMatchObject(FAILED_ONCE);
});

it("keeps the description when the file is no image", async () => {
  const world = createWorld({
    "services.images.fetchRemoteImageAsset": {
      bytes: new Uint8Array([1, 2, 3]),
      contentType: "text/html",
    },
  });

  const [required, background] = await world.enrich("enrichImageContent");

  expect(required).toMatchObject({ status: "fulfilled" });
  expect(background).toMatchObject({
    status: "rejected",
    reason: new Error("Deferred image asset is not a raster image"),
  });
  expect(world.names()).not.toContain("storage.images.uploadImageAsset");
});
