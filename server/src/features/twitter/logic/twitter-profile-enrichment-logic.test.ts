/**
 * The enrichment of a saved X profile on the isolated backend. The image
 * servers, the image model and Sentry are test doubles.
 */
import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { afterAll, beforeAll, expect, it, onTestFinished } from "vitest";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import type { BackendDatabaseClient } from "../../core/database/database";
import { createBackendStorage } from "../../core/live/backend-storage";
import { createTwitterProfileEnrichmentLogic } from "../../core/live/create-social-enrichers";
import { openObjectStorage } from "../../core/live/object-storage";
import { createTwitterLogic } from "../../core/live/x-workflows";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { runEnrichment } from "../../core/utils/deferred-enrichment";
import { createTestBackendServices } from "../../core/tests/test-services";
import { ImageAnalysisLogic } from "../../images/logic/image-analysis-logic";
import { settleEnrichment } from "../../social-content/utils/test-settle-enrichment";
import { XSyncStorage } from "../../x-sync/storage/x-sync-storage";
import {
  getTwitterProfileAvatarAssetPath,
  getTwitterProfileBannerAssetPath,
} from "../utils/image-assets";

const AVATAR_URL = "https://images.example.com/avatar.jpg";
const BANNER_URL = "https://images.example.com/banner.jpg";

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
      `example_author-${id}`,
      JSON.stringify({
        author_handle: "example_author",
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
    enrich: (waitForEnrichment = false, signal?: AbortSignal) =>
      runEnrichment(
        createTwitterProfileEnrichmentLogic({
          storage,
          services,
          imageAnalysis: new ImageAnalysisLogic({
            services,
            storage: storage.images,
          }),
          twitter: createTwitterLogic({ storage, services }),
        }).enrich({ entity_id: id, waitForEnrichment }, null),
        { waitForEnrichment, signal },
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
          Effect.runPromise(storage.social.hasImageAsset({ assetPath })),
        ),
      ),
  };
}

it("fails one time and keeps the images when the descriptions cannot be stored", async () => {
  const profile = await saveProfile();
  profile.services.openRouter!.chat = async () => {
    await profile.remove();
    return { content: "a person in a suit" };
  };
  const unhandled: unknown[] = [];
  const onUnhandled = (error: unknown) => void unhandled.push(error);
  process.on("unhandledRejection", onUnhandled);
  onTestFinished(() => void process.off("unhandledRejection", onUnhandled));

  await expect(profile.enrich()).rejects.toThrow("Content entity not found");

  expect(unhandled).toEqual([]);
  expect(await profile.storedImages()).toEqual([true, true]);
});

it("reports a profile image that cannot be stored and keeps the rest", async () => {
  const profile = await saveProfile();
  profile.services.openRouter!.chat = async () => ({
    content: "a person in a suit",
  });
  profile.services.twitter.fetchRemoteImageAsset = () =>
    Effect.fail(new Error("The image server refused the banner"));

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

it.each(["avatar", "banner"] as const)(
  "stops the request of the %s with the enrichment",
  async (image) => {
    const profile = await saveProfile();
    const { openRouter, social, twitter } = profile.services;
    openRouter!.chat = async () => ({ content: "a person in a suit" });
    const requested = Promise.withResolvers<void>();
    const closed = Promise.withResolvers<void>();
    (image === "avatar" ? social : twitter).fetchRemoteImageAsset = () =>
      Effect.callback(() => {
        requested.resolve();
        return Effect.sync(() => closed.resolve());
      });
    const caller = new AbortController();
    const enrichment = profile.enrich(false, caller.signal);
    await Promise.race([requested.promise, enrichment]);
    caller.abort();

    await expect(enrichment).rejects.toThrow("Request cancelled");
    await closed.promise;
    const [avatar, banner] = await profile.storedImages();
    expect(image === "avatar" ? avatar : banner).toBe(false);
  },
);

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
    entity: { type: "twitterProfile", author_handle: "example_author", media },
  });
  expect(background).toEqual({
    success: true,
    updated: true,
    message: undefined,
  });
  expect(await profile.storedImages()).toEqual([true, true]);
  expect(profile.reports).toEqual([]);
});
