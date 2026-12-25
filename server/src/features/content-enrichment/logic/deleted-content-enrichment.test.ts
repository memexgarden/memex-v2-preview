/**
 * An enrichment whose content goes away while it runs. The database, Storage
 * and all Logic are real. The AI provider, the site of the page and the object
 * store are doubles.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { afterAll, beforeAll, expect, onTestFinished, test } from "vitest";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { loadFacebookPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { FaviconDiscoveryService } from "@app/common/features/favicons/services/favicon-discovery-service";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createBackendStorage } from "../../core/live/backend-storage";
import { openObjectStorage } from "../../core/live/object-storage";
import { createBackendWorkflows } from "../../core/live/workflows";
import { openIsolatedDatabase } from "../../core/tests/isolated-database";
import { ZERO_USAGE } from "../../core/tests/test-open-router-responses";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { TestBackendSentryService } from "../../error-handling/services/test-backend-sentry-service";
import { XSyncStorage } from "../../x-sync/storage/x-sync-storage";
import { ContentEnrichmentLogic } from "./content-enrichment-logic";

const post = loadFacebookPostFixture();
const imageUrl = post.expected.imageUrls[0]!;
const answer = post.derived.imageDescriptionsByUrl[imageUrl]!;
const picture = readFileSync(
  new URL(
    "../../tiktok/testing/post-detail-7603570874620382478.avatar-medium.jpg",
    import.meta.url,
  ),
);

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);

afterAll(() => database?.close());

/** Keeps each uploaded object for its later downloads. */
function createObjectStore(): typeof fetch {
  const objects = new Map<string, ArrayBuffer>();
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST") {
      objects.set(request.url, await request.arrayBuffer());
      return Response.json({});
    }
    const object = objects.get(request.url);
    return object
      ? new Response(object)
      : Response.json({ message: "Object not found" }, { status: 404 });
  };
}

type World = Awaited<ReturnType<typeof saveContent>>;

/** Saved content. `during` runs in the middle of an outside request. */
async function saveContent(options: {
  type: "web" | "image";
  metadata: Record<string, string>;
  duringAnswer?: (world: World) => Promise<unknown>;
  duringIcon?: (world: World) => Promise<unknown>;
}) {
  const { db, query } = database;
  const userId = await database.createUser();
  const contentId = randomUUID();
  const storage = createBackendStorage({
    db,
    initDb: () => undefined,
    getServerTimestamp: Date.now,
    ...openObjectStorage({
      publicOrigin: "http://127.0.0.1:54321",
      serviceKey: randomUUID(),
      fetch: createObjectStore(),
    }),
    xSync: new XSyncStorage({ db, encryptionKey: "" }),
  });
  const metadata = await storage.contentBodies.offloadMetadataBodies(
    contentId,
    options.metadata,
  );
  await query(
    `insert into public.content_entities (id, type, user_id, metadata)
     values ($1, $2, $3, $4::jsonb)`,
    [contentId, options.type, userId, JSON.stringify(metadata)],
  );
  await query(
    `insert into public.user_content_entities (user_id, content_id)
     values ($1, $2)`,
    [userId, contentId],
  );

  const openRouter = new TestOpenRouterService();
  openRouter.setMockResponse("chat", async () => {
    await options.duringAnswer?.(world);
    return { content: answer, usage: ZERO_USAGE };
  });
  const sentry = new TestBackendSentryService();
  const testServices = createTestBackendServices({ db, openRouter });
  const services = {
    ...testServices,
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    backendSentry: sentry,
    images: {
      ...testServices.images,
      fetchRemoteImageForAnalysis: () =>
        Effect.succeed({
          bytesBase64: picture.toString("base64"),
          mimeType: "image/jpeg",
        }),
    },
    faviconDiscovery: new FaviconDiscoveryService({
      fetchFn: async (url) => {
        const { pathname } = new URL(url);
        if (pathname === "/") {
          return new Response('<link rel="icon" href="/logo.jpg">');
        }
        if (pathname !== "/logo.jpg")
          return new Response(null, { status: 404 });
        await options.duringIcon?.(world);
        return new Response(picture, {
          headers: { "content-type": "image/jpeg" },
        });
      },
    }),
  };
  const context = {
    db,
    services,
    getServerTimestamp: Date.now,
    storage,
  } as unknown as Parameters<typeof createBackendWorkflows>[0];
  const backgroundWork: Promise<unknown>[] = [];
  const deps = {
    ...context,
    ...createBackendWorkflows(context),
    userId,
    invokeRegisteredFunction: async () => ({ success: true }),
    backgroundTaskTracker: {
      track: ({ promise }: { promise: Promise<unknown> }) =>
        backgroundWork.push(promise),
    },
  } as unknown as FunctionHandlerDeps;

  const world = {
    contentId,
    paidRequests: openRouter.chatCalls,
    reports: () => sentry.reports.map(({ options: { context } }) => context),
    deleteContent: () =>
      deps.storage.pageInteractions.deletePageForUser(contentId, {
        user_id: userId,
      }),
    deleteAccount: async () => {
      await deps.storage.user.deleteUserData(userId);
      await query('delete from memex_auth."user" where id = $1', [userId]);
    },
    readMetadata: async () => {
      const rows = await query<{ metadata: Record<string, unknown> }>(
        "select metadata from public.content_entities where id = $1",
        [contentId],
      );
      return rows[0]?.metadata;
    },
    async enrich() {
      const output = await runBoundaryEffect(
        new ContentEnrichmentLogic(deps).enrichContent({
          entity_id: contentId,
          type: options.type,
        }),
      );
      await Promise.all(backgroundWork);
      return output;
    },
  };
  return world;
}

const page = { full_text: post.expected.text };

test("stores the summary of a page that stays", async () => {
  const world = await saveContent({ type: "web", metadata: page });

  await world.enrich();

  expect(await world.readMetadata()).toMatchObject({ summary: answer });
  expect(world.reports()).toEqual([]);
});

test.each<[string, (world: World) => Promise<unknown>]>([
  ["alone", (world) => world.deleteContent()],
  ["with its account", (world) => world.deleteAccount()],
])(
  "ends without a report when a page is deleted %s during its summary",
  async (_name, remove) => {
    const world = await saveContent({
      type: "web",
      metadata: page,
      duringAnswer: remove,
    });

    await expect(world.enrich()).resolves.toMatchObject({ success: true });

    expect(await world.readMetadata()).toBeUndefined();
    expect(world.paidRequests).toHaveLength(1);
    expect(world.reports()).toEqual([]);
  },
);

test("pays for no summary when the icon cannot be stored on a deleted page", async () => {
  const world = await saveContent({
    type: "web",
    metadata: { ...page, url: `https://${randomUUID()}.example.com/story` },
    duringIcon: (current) => current.deleteContent(),
  });

  await expect(world.enrich()).resolves.toMatchObject({
    success: true,
    updated: false,
  });

  expect(await world.readMetadata()).toBeUndefined();
  expect(world.paidRequests).toEqual([]);
  expect(world.reports()).toEqual([]);
});

test("ends without a failure when an image is deleted during its description", async () => {
  const world = await saveContent({
    type: "image",
    metadata: { original_url: imageUrl },
    duringAnswer: (current) => current.deleteContent(),
  });

  await expect(world.enrich()).resolves.toMatchObject({
    success: true,
    updated: false,
  });

  expect(world.paidRequests).toHaveLength(1);
  expect(world.reports()).toEqual([]);
});

test("reports a summary that the database refuses", async () => {
  const world = await saveContent({ type: "web", metadata: page });
  const name = `refuse_${world.contentId.replaceAll("-", "")}`;
  await database.query(
    `create function public.${name}() returns trigger language plpgsql as
     $$ begin raise exception 'The disk is full'; end $$`,
    [],
  );
  await database.query(
    `create trigger ${name} before update of metadata on public.content_entities
     for each row when (old.id = '${world.contentId}')
     execute function public.${name}()`,
    [],
  );
  onTestFinished(async () => {
    await database.query(`drop function public.${name}() cascade`, []);
  });

  await withExpectedConsoleCalls({
    expectations: [{ method: "error", messageIncludes: "The disk is full" }],
    run: () => world.enrich(),
  });

  expect(world.paidRequests).toHaveLength(1);
  expect(world.reports()).toEqual([
    "async-enrichment:web:background-enrichment",
  ]);
});
