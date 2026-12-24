import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import { ContentProcessingStorage } from "../../content-processing/storage/content-processing-storage";
import { MemexV1MigrationProgressStorage } from "../storage/memex-v1-migration-progress-storage";
import {
  MEMEX_V1_FIREBASE_PROJECT_ID,
  type MemexV1ProjectedContent,
} from "../utils/contracts";
import { MemexV1FirestoreSource } from "../utils/source";
import {
  prepareWebPayload,
  stageRequestSeed,
  stagingBatches,
} from "../utils/content-payload";

function page(
  type: "web" | "pdf" | "youtube" = "web",
): MemexV1ProjectedContent {
  const sourceId = randomUUID();
  const time = new Date().toISOString();
  return {
    sourceId,
    sourcePath: "personalContentMetadata/" + sourceId,
    sourceCreatedAt: time,
    sourceUpdatedAt: time,
    url: "https://memex.garden/",
    normalizedUrl: "memex.garden",
    contentType: type,
    sourceContentType: type,
    externalId: sourceId,
    contentId: randomUUID(),
    libraryId: randomUUID(),
    title: null,
    description: null,
    imageUrl: null,
    pdfSourceUploadId: type === "pdf" ? randomUUID() : null,
  };
}

it("bounds snapshot batches without mixing page types or changing request order", () => {
  const items = [
    ...Array.from({ length: 9 }, () => page()),
    ...Array.from({ length: 21 }, () => page("pdf")),
    ...Array.from({ length: 251 }, () => page("youtube")),
    page(),
  ];
  const batches = [...stagingBatches(items)];
  expect(batches.map(({ batch }) => batch.length)).toEqual([
    8, 1, 20, 1, 250, 1, 1,
  ]);
  expect(batches.map(({ offset }) => offset)).toEqual([
    0, 8, 9, 29, 30, 280, 281,
  ]);
  expect(batches.flatMap(({ batch }) => batch)).toEqual(items);
});

it("persists V1 HTML before processing, isolates download failures and reuses the saved body on retry", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const owner = await backend.createUser();
  const legacyFirebaseUid = randomUUID();
  const run = { id: randomUUID(), destination_user_id: owner.id };
  await backend.db.query(
    "insert into public.user_data_migration_runs (id,legacy_firebase_uid,destination_user_id,stage) values ($1,$2,$3,'paused')",
    [run.id, legacyFirebaseUid, owner.id],
  );
  const storage = new ContentProcessingStorage({
    db: backend.serviceClient,
  });
  const progress = new MemexV1MigrationProgressStorage({
    db: backend.serviceClient,
  });
  const html = readFileSync(
    new URL(
      "../../../../../client/touchpoints/web/index.html",
      import.meta.url,
    ),
    "utf8",
  ).trim();
  const good = page(),
    missing = page(),
    failed = page();
  let unavailable = true;
  const downloads: string[] = [];
  const source = new MemexV1FirestoreSource({
    projectId: MEMEX_V1_FIREBASE_PROJECT_ID,
    getAccessToken: async () => {
      throw new Error("Unexpected Firestore read");
    },
    getFirebaseIdToken: async (uid) => {
      expect(uid).toBe(legacyFirebaseUid);
      return { token: randomUUID(), expiresAt: Date.now() + 3600000 };
    },
    fetchImpl: async (input) => {
      const path = decodeURIComponent(
        new URL(String(input)).pathname.split("/o/")[1],
      );
      downloads.push(path);
      if (path.endsWith("/" + missing.sourceId))
        return new Response(null, { status: 404 });
      if (unavailable && path.endsWith("/" + failed.sourceId))
        return new Response(null, { status: 503 });
      return new Response(html, {
        headers: { "content-type": "application/x-memex-html-body" },
      });
    },
  });
  const seed = (
    item: MemexV1ProjectedContent,
    requestId?: string,
    previousStatus?: string,
  ) =>
    stageRequestSeed(
      { run, item, previousStatus },
      prepareWebPayload({
        item,
        requestId,
        legacyFirebaseUid,
        storage,
        source,
      }),
      (error) => String(error),
    );
  const seeds = await Effect.runPromise(
    Effect.forEach([failed, good, missing], (item) => seed(item), {
      concurrency: 3,
    }),
  );
  await Effect.runPromise(progress.seedRequests(seeds.flat()));
  const read = async (item: MemexV1ProjectedContent) => {
    const result = await backend.db.query(
      "select id,original_payload,overall_status,migration_error from public.content_processing_requests where migration_run_id=$1 and migration_item_id=$2",
      [run.id, item.contentId],
    );
    expect(result.rowCount).toBe(1);
    return result.rows[0];
  };
  const saved = await read(good);
  expect(saved.original_payload.data.html).toBe(html);
  expect(saved.overall_status).toBe("queued");
  expect(downloads).toContain(
    "u/" + legacyFirebaseUid + "/docContent/" + good.sourceId,
  );
  const absent = await read(missing);
  expect(absent.original_payload.data.url).toBe(missing.url);
  expect(absent.original_payload.data).not.toHaveProperty("html");
  expect(absent.overall_status).toBe("queued");
  const broken = await read(failed);
  expect(broken.overall_status).toBe("failed");
  expect(broken.migration_error).toContain("503");
  const rows = await Effect.runPromise(progress.listRequests(run.id));
  const request = rows.find((row) => row.migration_item_id === good.contentId);
  expect(request?.id).toBe(saved.id);
  expect(request).not.toHaveProperty("original_payload");
  const failedRetry = await Effect.runPromise(
    seed(failed, broken.id, broken.overall_status),
  );
  await Effect.runPromise(progress.seedRequests(failedRetry));
  expect(await read(failed)).toEqual(broken);
  unavailable = false;
  await Effect.runPromise(
    Effect.flatMap(seed(failed, broken.id, broken.overall_status), (seeds) =>
      progress.seedRequests(seeds),
    ),
  );
  const recovered = await read(failed);
  expect(recovered.id).toBe(broken.id);
  // The page stays failed, with a payload that a later retry can use.
  expect(recovered.overall_status).toBe("failed");
  expect(recovered.original_payload.data.html).toBe(html);
  downloads.length = 0;
  await Effect.runPromise(
    Effect.flatMap(seed(good, request?.id), (seeds) =>
      progress.seedRequests(seeds),
    ),
  );
  expect(downloads).toEqual([]);
  expect((await read(good)).original_payload.data.html).toBe(html);
  const mismatched = await Effect.runPromise(seed(missing, request?.id));
  expect(mismatched[0].original_payload).not.toHaveProperty("data.html");
  expect(downloads).toEqual([
    "u/" + legacyFirebaseUid + "/docContent/" + missing.sourceId,
  ]);
});
