import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { expect, it, onTestFinished } from "vitest";
import { getFaviconAssetPathForHost } from "@app/common/features/core/utils/content/favicon-asset-path";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { FaviconDiscoveryService } from "@app/common/features/favicons/services/favicon-discovery-service";
import type { BackendDatabase } from "../../core/database/database";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createBackendStorage } from "../../core/live/backend-storage";
import { openObjectStorage } from "../../core/live/object-storage";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { getGlobalImageAssetPath } from "../../core/utils/image-url";
import { XSyncStorage } from "../../x-sync/storage/x-sync-storage";
import { enrichWebContent } from "./enrich-web-content";

const icon = readFileSync(
  new URL(
    "../../tiktok/testing/post-detail-7603570874620382478.avatar-medium.jpg",
    import.meta.url,
  ),
);

/** Enriches a saved page. Its site and the image service are test doubles. */
async function enrichPage(options: {
  metadata: (origin: string) => Record<string, string>;
  fetchImage: () => Promise<{ bytes: Uint8Array; contentType: string }>;
}) {
  const backend = await createTestBackend();
  const { stack } = backend;
  const owner = await backend.createUser();
  const db = createClient<BackendDatabase>(
    stack.baseUrl,
    stack.serviceRoleKey,
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: withMemexApiRequests(fetch, [stack.baseUrl]) },
    },
  );
  const objects = openObjectStorage({
    publicOrigin: stack.baseUrl,
    serviceKey: stack.serviceRoleKey,
    fetch,
  });
  // The test stack keeps its objects, so each site has its own name.
  const host = `news-${randomUUID()}.example.com`;
  const origin = `https://${host}`;
  const pageId = randomUUID();
  const iconPath = getFaviconAssetPathForHost(host)!;
  const imagePath = getGlobalImageAssetPath(pageId);
  onTestFinished(async () => {
    await objects.objectStorage.remove({
      bucket: "images",
      paths: [iconPath, imagePath],
    });
    await backend.close();
  });
  const storage = createBackendStorage({
    db,
    initDb: () => undefined,
    getServerTimestamp: Date.now,
    ...objects,
    xSync: new XSyncStorage({ db, encryptionKey: "" }),
  });
  const metadata = await storage.contentBodies.offloadMetadataBodies(pageId, {
    url: `${origin}/story`,
    ...options.metadata(origin),
  });
  await backend.db.query(
    `insert into public.content_entities (id, type, user_id, metadata)
     values ($1, 'web', $2, $3::jsonb)`,
    [pageId, owner.id, JSON.stringify(metadata)],
  );
  const services = createTestBackendServices({ db });
  const reports: string[] = [];
  const result = await enrichWebContent(
    { entity_id: pageId, waitForEnrichment: true },
    {
      userId: owner.id,
      storage,
      services: {
        ...services,
        contentEnrichment: {
          optimizeRemoteImage: () =>
            Effect.fail(new Error("The image service is not available")),
          fetchRemoteImageAsset: options.fetchImage,
        },
        faviconDiscovery: new FaviconDiscoveryService({
          fetchFn: async (url) =>
            new URL(url).pathname === "/"
              ? new Response('<link rel="icon" href="/logo.jpg">')
              : new URL(url).pathname === "/logo.jpg"
                ? new Response(icon, {
                    headers: { "content-type": "image/jpeg" },
                  })
                : new Response(null, { status: 404 }),
        }),
        backendSentry: {
          captureException: (_error: Error, { context }: { context: string }) =>
            reports.push(context),
        },
      },
    } as unknown as FunctionHandlerDeps,
  );

  const { rows } = await backend.db.query<{ metadata: object }>(
    "select metadata from public.content_entities where id = $1",
    [pageId],
  );
  return {
    origin,
    iconPath,
    imagePath,
    result,
    reports,
    metadata: rows[0]!.metadata,
    async stored(path: string) {
      const { data } = await objects.objectStorage.download({
        bucket: "images",
        path,
      });
      return data && Buffer.from(await data.arrayBuffer());
    },
  };
}

it("stores the icon of a page when its preview image fails", async () => {
  const page = await enrichPage({
    metadata: (origin) => ({ image_url: `${origin}/preview.jpg` }),
    fetchImage: async () => {
      throw new Error("Failed to fetch web social preview image");
    },
  });

  expect(page.result).toMatchObject({
    requiredResult: {
      success: true,
      updated: true,
      message: `No-op: failed to store web social preview image; Stored web favicon at ${page.iconPath}`,
      entity: { favicon_url: `${page.origin}/logo.jpg` },
    },
  });
  expect(page.reports).toEqual(["async-enrichment:web:download-og-meta-image"]);
  expect(await page.stored(page.iconPath)).toEqual(icon);
  expect(await page.stored(page.imagePath)).toBeNull();
  expect(page.metadata).toMatchObject({
    favicon_url: `${page.origin}/logo.jpg`,
  });
});

it("stores the original preview image when the image service fails", async () => {
  const page = await enrichPage({
    metadata: () => ({
      html: '<meta property="og:image" content="/preview.jpg">',
    }),
    fetchImage: async () => ({ bytes: icon, contentType: "image/jpeg" }),
  });

  expect(page.result).toMatchObject({
    requiredResult: {
      message: `Stored web social preview image at ${page.imagePath}; Stored web favicon at ${page.iconPath}`,
    },
  });
  expect(page.reports).toEqual(["async-enrichment:web:optimize-og-meta-image"]);
  expect(await page.stored(page.imagePath)).toEqual(icon);
  expect(page.metadata).toMatchObject({
    image_url: `${page.origin}/preview.jpg`,
    favicon_url: `${page.origin}/logo.jpg`,
  });
});
