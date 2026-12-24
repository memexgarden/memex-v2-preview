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
import { XSyncStorage } from "../../x-sync/storage/x-sync-storage";
import { enrichWebContent } from "./enrich-web-content";

const icon = readFileSync(
  new URL(
    "../../tiktok/testing/post-detail-7603570874620382478.avatar-medium.jpg",
    import.meta.url,
  ),
);

it("stores the icon of a page when its preview image fails", async () => {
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
  const asset = { bucket: "images", path: getFaviconAssetPathForHost(host)! };
  onTestFinished(async () => {
    await objects.objectStorage.remove({
      bucket: asset.bucket,
      paths: [asset.path],
    });
    await backend.close();
  });
  const pageId = randomUUID();
  await backend.db.query(
    `insert into public.content_entities (id, type, user_id, metadata)
     values ($1, 'web', $2, $3::jsonb)`,
    [
      pageId,
      owner.id,
      JSON.stringify({
        url: `https://${host}/story`,
        image_url: `https://${host}/preview.jpg`,
      }),
    ],
  );
  const services = createTestBackendServices({ db });
  const reports: string[] = [];
  const result = await enrichWebContent(
    { entity_id: pageId, waitForEnrichment: true },
    {
      userId: owner.id,
      storage: createBackendStorage({
        db,
        initDb: () => undefined,
        getServerTimestamp: Date.now,
        ...objects,
        xSync: new XSyncStorage({ db, encryptionKey: "" }),
      }),
      services: {
        ...services,
        contentEnrichment: {
          fetchRemoteImageAsset: async () => {
            throw new Error("Failed to fetch web social preview image");
          },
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

  expect(result).toMatchObject({
    requiredResult: {
      success: true,
      updated: true,
      message: `No-op: failed to store web social preview image; Stored web favicon at ${asset.path}`,
      entity: { id: pageId, favicon_url: `https://${host}/logo.jpg` },
    },
  });
  expect(reports).toEqual(["async-enrichment:web:download-og-meta-image"]);
  const { data } = await objects.objectStorage.download(asset);
  expect(Buffer.from(await data!.arrayBuffer()).equals(icon)).toBe(true);
  const { rows } = await backend.db.query(
    "select metadata->>'favicon_url' as icon from public.content_entities where id = $1",
    [pageId],
  );
  expect(rows).toEqual([{ icon: `https://${host}/logo.jpg` }]);
});
