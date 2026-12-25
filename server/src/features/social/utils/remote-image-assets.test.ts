import { Effect } from "effect";
import { expect, test } from "vitest";
import type { SocialImageAssetTransform } from "../types";
import {
  uploadRemoteImageAsset,
  uploadRemoteImageAssetFromSources,
} from "./remote-image-assets";

const ORIGINAL = new Uint8Array([1]);
const TRANSFORMED = new Uint8Array([2]);

test("stores the original image when no processing is asked", async () => {
  const world = createWorld();

  const asset = await Effect.runPromise(
    uploadRemoteImageAsset(world.deps, {
      sourceUrl: "https://a.test/a.png",
      assetPath: "social/a",
    }),
  );

  expect(asset).toEqual({ bytes: ORIGINAL, contentType: "image/png" });
  expect(world.stored).toEqual([
    { assetPath: "social/a", bytes: ORIGINAL, contentType: "image/png" },
  ]);
  expect(world.transforms).toEqual([]);
});

test("replaces the stored original with the processed image", async () => {
  const world = createWorld();

  const asset = await Effect.runPromise(
    uploadRemoteImageAsset(world.deps, {
      sourceUrl: "https://a.test/a.png",
      assetPath: "social/a",
      processing: { format: "webp" },
    }),
  );

  expect(asset).toEqual({ bytes: TRANSFORMED, contentType: "image/webp" });
  expect(world.stored).toEqual([
    { assetPath: "social/a", bytes: ORIGINAL, contentType: "image/png" },
    { assetPath: "social/a", bytes: TRANSFORMED, contentType: "image/webp" },
  ]);
  expect(world.transforms).toEqual([
    { width: 1600, height: 1600, resize: "contain", quality: 80 },
  ]);
});

test("uses the first source that works and skips empty ones", async () => {
  const world = createWorld({ failing: ["https://a.test/broken.png"] });

  const asset = await Effect.runPromise(
    uploadRemoteImageAssetFromSources(world.deps, {
      sourceUrls: [
        undefined,
        "  ",
        "https://a.test/broken.png",
        " https://a.test/good.png ",
        "https://a.test/later.png",
      ],
      assetPath: "social/a",
    }),
  );

  expect(asset.sourceUrl).toBe("https://a.test/good.png");
  expect(world.fetched).toEqual([
    "https://a.test/broken.png",
    "https://a.test/good.png",
  ]);
});

test("reports the last failure when no source works", async () => {
  const world = createWorld({
    failing: ["https://a.test/1.png", "https://a.test/2.png"],
  });

  await expect(
    Effect.runPromise(
      uploadRemoteImageAssetFromSources(world.deps, {
        sourceUrls: ["https://a.test/1.png", "https://a.test/2.png"],
        assetPath: "social/a",
      }),
    ),
  ).rejects.toThrow("No image at https://a.test/2.png");
  await expect(
    Effect.runPromise(
      uploadRemoteImageAssetFromSources(world.deps, {
        sourceUrls: [undefined],
        assetPath: "social/a",
      }),
    ),
  ).rejects.toThrow("No avatar source URLs were available");
});

function createWorld({ failing = [] }: { failing?: string[] } = {}) {
  const fetched: string[] = [];
  const stored: unknown[] = [];
  const transforms: SocialImageAssetTransform[] = [];
  return {
    fetched,
    stored,
    transforms,
    deps: {
      service: {
        fetchRemoteImageAsset(sourceUrl: string) {
          fetched.push(sourceUrl);
          return failing.includes(sourceUrl)
            ? Effect.fail(new Error(`No image at ${sourceUrl}`))
            : Effect.succeed({ bytes: ORIGINAL, contentType: "image/png" });
        },
      },
      storage: {
        uploadImageAsset: (asset: unknown) =>
          Effect.sync(() => void stored.push(asset)),
        downloadTransformedImageAsset: (params: {
          transform: SocialImageAssetTransform;
        }) =>
          Effect.sync(() => {
            transforms.push(params.transform);
            return TRANSFORMED;
          }),
      },
    },
  };
}
