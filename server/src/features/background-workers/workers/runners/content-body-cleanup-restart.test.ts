import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { expect, it, onTestFinished, vi } from "vitest";
import {
  CONTENT_BODIES_STORAGE_BUCKET,
  type ContentBodyRef,
} from "@app/common/features/content-bodies/types";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { openObjectStorage } from "../../../core/live/object-storage";
import { createTestBackend } from "../../../core/tests/api";
import { RequestCancelledError } from "../../../core/utils/boundary-effect";
import { ContentBodyCleanupLogic } from "../../../content-bodies/logic/content-body-cleanup-logic";
import { ContentBodyMaintenanceStorage } from "../../../content-bodies/storage/content-body-maintenance-storage";
import { ContentBodyStorage } from "../../../content-bodies/storage/content-body-storage";
import type { ContentBodyStorageInterface } from "../../../content-bodies/types";
import { TestBackendSentryService } from "../../../error-handling/services/test-backend-sentry-service";
import { createGate } from "../test-background-workers-runtime";
import { createContentBodyCleanupRunner } from "./content-body-cleanup";

const htmlPrimary = readFileSync(
  new URL(
    "../../../linkedIn/testing/linkedin-7475148172114284544-no-quote.html",
    import.meta.url,
  ),
  "utf8",
);
const htmlReplacement = readFileSync(
  new URL(
    "../../../linkedIn/testing/linkedin-7474903468013703168-has-quote.html",
    import.meta.url,
  ),
  "utf8",
);

const consoleLike = { log: () => {}, error: () => {} };

interface OffloadedHtmlMetadata {
  html_ref?: ContentBodyRef | null;
}

function requireRef(
  metadata: OffloadedHtmlMetadata,
  label: string,
): ContentBodyRef {
  if (!metadata.html_ref) {
    throw new Error(`Expected ${label} html_ref`);
  }
  return metadata.html_ref;
}

async function setup() {
  const backend = await createTestBackend();
  const user = await backend.createUser({ initialize: false });
  const adminAccess = openObjectStorage({
    fetch: withMemexApiRequests(fetch, [backend.stack.baseUrl]),
    publicOrigin: backend.stack.baseUrl,
    serviceKey: backend.stack.serviceRoleKey,
  });
  const contentBodies = new ContentBodyStorage(adminAccess);
  const createdEntityIds: string[] = [];
  const createdPaths = new Set<string>();
  const runners: Array<ReturnType<typeof createContentBodyCleanupRunner>> = [];
  const sentry = new TestBackendSentryService();

  onTestFinished(async () => {
    try {
      await Promise.allSettled(runners.map((runner) => runner.stop()));
      if (createdEntityIds.length > 0) {
        await backend.db.query(
          "delete from public.content_entities where id = any($1::uuid[])",
          [createdEntityIds],
        );
        // Deleting an entity queues its last body too.
        await backend.db.query(
          "delete from public.content_body_object_deletions where content_entity_id = any($1::uuid[])",
          [createdEntityIds],
        );
      }
      if (createdPaths.size > 0) {
        await adminAccess.objectStorage.remove({
          bucket: CONTENT_BODIES_STORAGE_BUCKET,
          paths: [...createdPaths],
        });
      }
    } finally {
      await backend.close();
    }
  });

  async function offloadHtml(
    entityId: string,
    html: string,
  ): Promise<{ metadata: OffloadedHtmlMetadata; ref: ContentBodyRef }> {
    const metadata = await contentBodies.offloadMetadataBodies(entityId, {
      html,
    });
    const ref = requireRef(metadata as OffloadedHtmlMetadata, entityId);
    createdPaths.add(ref.path);
    return { metadata: metadata as OffloadedHtmlMetadata, ref };
  }

  async function seedEntityWithReReferencedLiveBody() {
    const entityId = randomUUID();
    createdEntityIds.push(entityId);
    const initial = await offloadHtml(entityId, htmlPrimary);
    await backend.db.query(
      `insert into public.content_entities (id, type, external_id, user_id, metadata)
       values ($1, 'web', $2, $3, $4)`,
      [entityId, `cleanup-live-${entityId}`, user.id, initial.metadata],
    );

    const replaced = await offloadHtml(entityId, htmlReplacement);
    await backend.db.query(
      "update public.content_entities set metadata = $1 where id = $2",
      [replaced.metadata, entityId],
    );

    // Re-referencing the original content-addressed path leaves a stale queue
    // row for a live body, which claim_unreferenced_content_body_objects skips.
    await backend.db.query(
      "update public.content_entities set metadata = $1 where id = $2",
      [initial.metadata, entityId],
    );

    return {
      entityId,
      liveRef: initial.ref,
      replacedRef: replaced.ref,
    };
  }

  async function seedEntityWithReplacedBody() {
    const entityId = randomUUID();
    createdEntityIds.push(entityId);
    const initial = await offloadHtml(entityId, htmlReplacement);
    await backend.db.query(
      `insert into public.content_entities (id, type, external_id, user_id, metadata)
       values ($1, 'web', $2, $3, $4)`,
      [entityId, `cleanup-pending-${entityId}`, user.id, initial.metadata],
    );

    const next = await offloadHtml(entityId, htmlPrimary);
    await backend.db.query(
      "update public.content_entities set metadata = $1 where id = $2",
      [next.metadata, entityId],
    );

    return {
      entityId,
      liveRef: next.ref,
      replacedRef: initial.ref,
    };
  }

  async function setQueueAgeDays(path: string, daysAgo: number) {
    await backend.db.query(
      `update public.content_body_object_deletions
       set enqueued_at = now() - ($2 * interval '1 day')
       where path = $1`,
      [path, daysAgo],
    );
  }

  async function queuedPaths(entityIds: string[]) {
    const { rows } = await backend.db.query<{ path: string }>(
      `select path
       from public.content_body_object_deletions
       where content_entity_id = any($1::uuid[])
       order by enqueued_at asc, path asc`,
      [entityIds],
    );
    return rows.map((row) => row.path);
  }

  async function readStoredBody(path: string) {
    const { data, error } = await adminAccess.objectStorage.download({
      bucket: CONTENT_BODIES_STORAGE_BUCKET,
      path,
    });
    if (error || !data) return null;
    return data.text();
  }

  async function entityHtmlPath(entityId: string) {
    const { rows } = await backend.db.query<{ path: string | null }>(
      "select metadata->'html_ref'->>'path' as path from public.content_entities where id = $1",
      [entityId],
    );
    return rows[0]?.path ?? null;
  }

  function createRunner(options?: {
    applicationName?: string;
    removeBodies?: (
      paths: string[],
      removeReal: (paths: string[]) => Promise<void>,
    ) => Promise<void>;
  }) {
    const wrappedBodies: ContentBodyStorageInterface = {
      readBodyEffect: (ref) => contentBodies.readBodyEffect(ref),
      offloadMetadataBodies: (entityId, metadata) =>
        contentBodies.offloadMetadataBodies(entityId, metadata),
      hydrateBodiesEffect: (target, hydrateOptions) =>
        contentBodies.hydrateBodiesEffect(target, hydrateOptions),
      hydrateManyBodies: (targets, hydrateOptions) =>
        contentBodies.hydrateManyBodies(targets, hydrateOptions),
      removeBodies: (paths) =>
        options?.removeBodies
          ? options.removeBodies(paths, (nextPaths) =>
              contentBodies.removeBodies(nextPaths),
            )
          : contentBodies.removeBodies(paths),
    };
    const logic = new ContentBodyCleanupLogic({
      contentBodies: wrappedBodies,
      maintenance: new ContentBodyMaintenanceStorage({
        createClient: () =>
          new Client({
            connectionString: backend.stack.databaseUrl,
            application_name:
              options?.applicationName ?? "memex-content-body-cleanup-test",
          }),
      }),
      sentry,
    });
    const runner = createContentBodyCleanupRunner({
      consoleLike,
      createDependencies: () => ({ logic, sentry }),
    });
    runners.push(runner);
    return runner;
  }

  return {
    backend,
    reports: sentry.reports,
    seedEntityWithReReferencedLiveBody,
    seedEntityWithReplacedBody,
    setQueueAgeDays,
    queuedPaths,
    readStoredBody,
    entityHtmlPath,
    createRunner,
  };
}

it("finishes the active batch on stop, preserves live bodies, and drains remaining cleanup on restart", async () => {
  const {
    reports,
    seedEntityWithReReferencedLiveBody,
    seedEntityWithReplacedBody,
    setQueueAgeDays,
    queuedPaths,
    readStoredBody,
    entityHtmlPath,
    createRunner,
  } = await setup();

  const first = await seedEntityWithReReferencedLiveBody();
  const second = await seedEntityWithReplacedBody();
  const entityIds = [first.entityId, second.entityId];

  await setQueueAgeDays(first.replacedRef.path, 4);
  await setQueueAgeDays(first.liveRef.path, 3);
  await setQueueAgeDays(second.replacedRef.path, 2);

  expect(await queuedPaths(entityIds)).toEqual([
    first.replacedRef.path,
    first.liveRef.path,
    second.replacedRef.path,
  ]);

  const batchStarted = createGate();
  const releaseBatch = createGate();
  const removedBatches: string[][] = [];

  const runner = createRunner({
    removeBodies: async (paths, removeReal) => {
      removedBatches.push(paths);
      batchStarted.open();
      await releaseBatch.opened;
      await removeReal(paths);
    },
  });

  const activeRun = runner.run({ batchSize: 2 });
  const cancelled = expect(activeRun).rejects.toBeInstanceOf(
    RequestCancelledError,
  );

  await Promise.race([batchStarted.opened, activeRun]);
  const stopped = runner.stop();
  releaseBatch.open();
  await stopped;
  await cancelled;

  expect(removedBatches).toEqual([[first.replacedRef.path]]);
  expect(await queuedPaths(entityIds)).toEqual([second.replacedRef.path]);
  expect(await readStoredBody(first.replacedRef.path)).toBeNull();
  expect(await readStoredBody(first.liveRef.path)).toBe(htmlPrimary);
  expect(await entityHtmlPath(first.entityId)).toBe(first.liveRef.path);
  expect(await readStoredBody(second.replacedRef.path)).toBe(htmlReplacement);
  expect(await readStoredBody(second.liveRef.path)).toBe(htmlPrimary);
  expect(reports).toEqual([]);

  const restarted = createRunner();
  await restarted.start();
  await vi.waitFor(
    async () => expect(await queuedPaths(entityIds)).toEqual([]),
    { timeout: 10_000 },
  );

  expect(await readStoredBody(second.replacedRef.path)).toBeNull();
  expect(await readStoredBody(first.liveRef.path)).toBe(htmlPrimary);
  expect(await readStoredBody(second.liveRef.path)).toBe(htmlPrimary);
  expect(reports).toEqual([]);
});

it("rolls back an uncommitted batch when the database session drops and drains it on restart", async () => {
  const {
    backend,
    reports,
    seedEntityWithReReferencedLiveBody,
    setQueueAgeDays,
    queuedPaths,
    readStoredBody,
    entityHtmlPath,
    createRunner,
  } = await setup();

  const entity = await seedEntityWithReReferencedLiveBody();
  const entityIds = [entity.entityId];

  await setQueueAgeDays(entity.replacedRef.path, 4);
  await setQueueAgeDays(entity.liveRef.path, 3);

  const appName = `memex-cleanup-drop-${randomUUID().slice(0, 8)}`;
  const batchStarted = createGate();
  const releaseBatch = createGate();

  const runner = createRunner({
    applicationName: appName,
    removeBodies: async (paths, removeReal) => {
      await removeReal(paths);
      // Object storage has committed, but the queue claim is still open.
      batchStarted.open();
      await releaseBatch.opened;
    },
  });

  const activeRun = runner.run({ batchSize: 10 });
  const failure = expect(activeRun).rejects.toThrow();

  await Promise.race([batchStarted.opened, activeRun]);
  try {
    const terminated = await backend.db.query<{ terminated: boolean }>(
      `select pg_terminate_backend(pid) as terminated
     from pg_stat_activity
     where application_name = $1`,
      [appName],
    );
    expect(terminated.rows.some((row) => row.terminated)).toBe(true);
  } finally {
    releaseBatch.open();
  }
  await failure;
  await runner.stop();

  expect(await queuedPaths(entityIds)).toEqual([
    entity.replacedRef.path,
    entity.liveRef.path,
  ]);
  expect(await readStoredBody(entity.replacedRef.path)).toBeNull();
  expect(await readStoredBody(entity.liveRef.path)).toBe(htmlPrimary);

  const reportsBeforeRestart = reports.length;
  const restarted = createRunner();
  await restarted.start();
  await vi.waitFor(
    async () => expect(await queuedPaths(entityIds)).toEqual([]),
    { timeout: 10_000 },
  );

  expect(await readStoredBody(entity.replacedRef.path)).toBeNull();
  expect(await readStoredBody(entity.liveRef.path)).toBe(htmlPrimary);
  expect(await entityHtmlPath(entity.entityId)).toBe(entity.liveRef.path);
  expect(reports).toHaveLength(reportsBeforeRestart);
});
