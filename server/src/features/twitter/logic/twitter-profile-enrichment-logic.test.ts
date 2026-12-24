/**
 * The enrichment of a saved X profile on the isolated backend. The image
 * servers, the image model and Sentry are test doubles.
 */
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Effect } from "effect";
import { afterAll, beforeAll, expect, it, onTestFinished } from "vitest";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import type { BackendDatabaseClient } from "../../core/database/database";
import { createBackendStorage } from "../../core/live/backend-storage";
import { createTwitterProfileEnrichmentLogic } from "../../core/live/create-social-enrichers";
import { openObjectStorage } from "../../core/live/object-storage";
import { createTwitterLogic } from "../../core/live/x-workflows";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { ImageAnalysisLogic } from "../../images/logic/image-analysis-logic";
import { settleEnrichment } from "../../social-content/utils/test-settle-enrichment";
import { XSyncStorage } from "../../x-sync/storage/x-sync-storage";
import {
  getTwitterProfileAvatarAssetPath,
  getTwitterProfileBannerAssetPath,
} from "../utils/image-assets";

// From the recorded profile testing/profile-andrewyang.json.
const AVATAR_URL =
  "https://pbs.twimg.com/profile_images/1974998523805421568/0K2jK_mC_normal.jpg";
const BANNER_URL =
  "https://pbs.twimg.com/profile_banners/0000000001/1758016805";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
});

afterAll(() => backend.close());

async function saveProfile() {
  const { stack } = backend;
  const db: BackendDatabaseClient = backend.serviceClient;
  const files = openObjectStorage({
    publicOrigin: stack.baseUrl,
    serviceKey: stack.serviceRoleKey,
    fetch,
  });
  const storage = createBackendStorage({
    db,
    initDb: () => undefined,
    getServerTimestamp: Date.now,
    ...files,
    xSync: new XSyncStorage({ db, encryptionKey: "" }),
  });
  const services = createTestBackendServices({ db });
  services.images.fetchRemoteImageForAnalysis = () =>
    Effect.succeed({ bytesBase64: "AA==", mimeType: "image/jpeg" });
  const reports: Array<{ error: string; context?: string }> = [];
  services.backendSentry.captureException = (error, options) =>
    void reports.push({
      error: error instanceof Error ? error.message : String(error),
      context: options?.context,
    });

  const id = randomUUID();
  const assetPaths = [
    getTwitterProfileAvatarAssetPath(id),
    getTwitterProfileBannerAssetPath(id),
  ];
  onTestFinished(async () => {
    await files.objectStorage.remove({
      bucket: "images",
      paths: assetPaths.map((path) => `images/${path}`),
    });
  });
  await backend.db.query(
    `insert into public.content_entities
       (id, type, external_id, lifecycle_status, metadata)
     values ($1, 'twitterProfile', $2, 'enrichment-done', $3::jsonb)`,
    [
      id,
      `andrewyang-${id}`,
      JSON.stringify({
        author_handle: "AndrewYang",
        media: [
          { type: "avatar", original_url: AVATAR_URL },
          { type: "banner", original_url: BANNER_URL },
        ],
      }),
    ],
  );

  return {
    services,
    reports,
    remove: () =>
      backend.db.query("delete from public.content_entities where id = $1", [
        id,
      ]),
    enrich: (waitForEnrichment = false) =>
      Effect.runPromise(
        createTwitterProfileEnrichmentLogic({
          storage,
          services,
          imageAnalysis: new ImageAnalysisLogic({
            services,
            storage: storage.images,
          }),
          twitter: createTwitterLogic({ storage, services }),
        }).enrich({ entity_id: id, waitForEnrichment }, null),
      ),
    readMedia: async () => {
      const { rows } = await backend.db.query(
        "select metadata -> 'media' as media from public.content_entities where id = $1",
        [id],
      );
      return rows[0]?.media;
    },
    storedImages: () =>
      Promise.all(
        assetPaths.map((assetPath) =>
          storage.social.hasImageAsset({ assetPath }),
        ),
      ),
  };
}

it("fails alone when the profile is deleted while its images are read", async () => {
  const profile = await saveProfile();
  profile.services.openRouter!.chat = async () => {
    await profile.remove();
    return { content: "a person in a suit" };
  };
  // The images arrive after the description could not be written.
  const image = await profile.services.social.fetchRemoteImageAsset(AVATAR_URL);
  const slowImage = () => delay(1_000, image);
  profile.services.social.fetchRemoteImageAsset = slowImage;
  profile.services.twitter.fetchRemoteImageAsset = slowImage;
  const unhandled: unknown[] = [];
  const onUnhandled = (error: unknown) => void unhandled.push(error);
  process.on("unhandledRejection", onUnhandled);
  onTestFinished(() => void process.off("unhandledRejection", onUnhandled));

  await expect(profile.enrich()).rejects.toThrow("Content entity not found");

  expect(unhandled).toEqual([]);
});

it("reports a profile image that cannot be stored and keeps the rest", async () => {
  const profile = await saveProfile();
  profile.services.openRouter!.chat = async () => ({
    content: "a person in a suit",
  });
  profile.services.twitter.fetchRemoteImageAsset = async () => {
    throw new Error("The image server refused the banner");
  };

  const result = await withExpectedConsoleCalls({
    expectations: [
      {
        method: "error",
        messageIncludes: "Failed to enrich Twitter profile image",
      },
    ],
    run: () => profile.enrich(),
  });
  expect(result).toMatchObject({ success: true, updated: true });

  expect(await profile.readMedia()).toEqual([
    {
      type: "avatar",
      original_url: AVATAR_URL,
      description: "a person in a suit",
    },
    {
      type: "banner",
      original_url: BANNER_URL,
      description: "a person in a suit",
    },
  ]);
  expect(await profile.storedImages()).toEqual([true, false]);
  expect(profile.reports).toEqual([
    {
      error: "The image server refused the banner",
      context: "async-enrichment:twitterProfile:upload-image",
    },
  ]);
});

it("gives a waiting caller the described profile and stores its images after that", async () => {
  const profile = await saveProfile();
  profile.services.openRouter!.chat = async () => ({
    content: "a person in a suit",
  });

  const { required, background } = await settleEnrichment(
    await profile.enrich(true),
  );

  const media = await profile.readMedia();
  expect(media).toMatchObject([
    { type: "avatar", description: "a person in a suit" },
    { type: "banner", description: "a person in a suit" },
  ]);
  expect(required).toMatchObject({
    success: true,
    updated: true,
    entity: { type: "twitterProfile", author_handle: "AndrewYang", media },
  });
  expect(background).toEqual({
    success: true,
    updated: true,
    message: undefined,
  });
  expect(await profile.storedImages()).toEqual([true, true]);
  expect(profile.reports).toEqual([]);
});
