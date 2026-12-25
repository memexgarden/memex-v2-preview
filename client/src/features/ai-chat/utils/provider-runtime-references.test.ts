import { expect, it, onTestFinished, vi } from "vitest";
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from "@app/common/features/self-hosting/types";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  setupSharedReadApp,
  runOnTestServer,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";

runOnTestServer();

const STATUS_READ = "get_content_processing_wait_status";

/** An account that sends a chat with an unsaved post whose video is not transcribed. */
async function setup() {
  const app = await setupSharedReadApp();
  app.services.logger = new MemoryLoggerService();
  const userId = app.first.user.id;
  const { rows } = await app.sql.query<{ id: string }>(
    "insert into public.content_processing_requests(user_id,content_type,original_payload,enrichment_status) values ($1,'tiktok','{}','running') returning id",
    [userId],
  );
  const jobId = rows[0].id;
  // The tests share one database, so each one has its own video.
  const videoId = String(crypto.getRandomValues(new Uint32Array(1))[0]);
  const post = {
    id: crypto.randomUUID(),
    type: "tiktok",
    external_id: videoId,
    url: `https://www.tiktok.com/@memex/video/${videoId}`,
    media: [{ type: "video", url: "https://example.com/post.mp4" }],
    created_at: 1,
    updated_at: 1,
  } as unknown as ContentEntity;
  const server = watchCloudCalls(app);
  const { callFunction } = app.cloud;
  // The answer of the save names the job that transcribes the video.
  app.cloud.callFunction = (async (
    name: never,
    input: never,
    options?: never,
  ) => {
    const answer = await callFunction.call(app.cloud, name, input, options);
    return String(name) === "save-content-entity"
      ? { ...(answer as object), jobId }
      : answer;
  }) as typeof callFunction;
  app.cloud.setMockResponse(
    "get-agent-reference-context",
    async ({ contentIds }: { contentIds: string[] }) => ({
      sources: [],
      annotations: [],
      contentEntities: (await server.saved(userId))
        .filter(({ id }) => contentIds.includes(id))
        .map(({ id, metadata }) => ({ ...metadata, id })),
    }),
  );
  const subscriptions = new Map<string, { onChange: () => void }>();
  app.services.contentProcessingRealtime = {
    subscribe: ({ subscriptionId, onReady, onChange }) => {
      const change = onChange as () => void;
      subscriptions.set(subscriptionId, { onChange: change });
      queueMicrotask(onReady as () => void);
    },
    unsubscribe: (subscriptionId) => {
      subscriptions.delete(subscriptionId);
    },
  };
  const statusReads = () =>
    app.paths.filter((path) => path === STATUS_READ).length;
  return {
    ...app,
    savedIds: async () => (await server.saved(userId)).map(({ id }) => id),
    jobId,
    post,
    statusReads,
    subscriptions,
    finishEnrichment: (status: "completed" | "failed", message?: string) =>
      app.sql.query(
        "update public.content_processing_requests set enrichment_status = $2, last_error_message = $3 where id = $1",
        [jobId, status, message ?? null],
      ),
    prepare: () =>
      app.bgModules.aiChat.prepareProviderRuntimeReferences({
        preparationId: crypto.randomUUID(),
        selectedContentIds: [],
        selectedUnsavedReferenceIds: ["post"],
        unsavedReferences: [{ clientReferenceId: "post", entity: post }],
      }),
  };
}

it("prepares a post after its video is transcribed", async () => {
  const app = await setup();
  const prepared = app.prepare();
  await vi.waitFor(() => expect(app.statusReads()).toBeGreaterThan(0));
  await app.finishEnrichment("completed");
  for (const { onChange } of app.subscriptions.values()) onChange();

  const answer = await prepared;
  const [savedId, ...otherIds] = await app.savedIds();
  expect(otherIds).toEqual([]);
  expect(answer).toMatchObject({
    contentEntityIds: [savedId],
    contentEntities: [{ id: savedId }],
    contentProcessingRequestIds: [app.jobId],
    hydratedReferenceIdMap: { post: savedId },
  });
  expect(app.subscriptions.size).toBe(0);
});

it("reports why the transcription of a post failed", async () => {
  const app = await setup();
  await app.finishEnrichment("failed", "The video is private");

  await expect(app.prepare()).rejects.toThrow("The video is private");
  expect(app.subscriptions.size).toBe(0);
});

it("prepares a post on an instance without Realtime", async () => {
  Reflect.set(globalThis, MEMEX_RUNTIME_CONFIG_GLOBAL, {
    capabilities: { realtime: false },
  });
  onTestFinished(() => {
    Reflect.deleteProperty(globalThis, MEMEX_RUNTIME_CONFIG_GLOBAL);
  });
  const app = await setup();
  // The Realtime service subscribes to nothing on such an instance.
  app.services.contentProcessingRealtime.subscribe = () => undefined;
  const prepared = app.prepare();
  await vi.waitFor(() => expect(app.paths).toContain(STATUS_READ));
  await app.finishEnrichment("completed");

  const { contentEntityIds } = await prepared;
  expect(contentEntityIds).toHaveLength(1);
  expect(await app.savedIds()).toEqual(contentEntityIds);
});

it("stops the wait for a transcription when the module closes", async () => {
  const app = await setup();
  const prepared = expect(app.prepare()).rejects.toMatchObject({
    name: "AbortError",
  });
  await vi.waitFor(() => expect(app.statusReads()).toBeGreaterThan(0));
  await app.modules.aiChat.cleanup();

  await prepared;
  expect(app.subscriptions.size).toBe(0);
});

it("stops a chat search with its caller", async () => {
  const app = await setup();
  let searchSignal: AbortSignal | undefined;
  const started = Promise.withResolvers<void>();
  const { callFunction } = app.cloud;
  app.cloud.callFunction = ((name: never, input: never, options?: never) => {
    if (String(name) !== "search-content") {
      return callFunction.call(app.cloud, name, input, options);
    }
    searchSignal = (options as { signal?: AbortSignal } | undefined)?.signal;
    started.resolve();
    return new Promise(() => {});
  }) as typeof callFunction;
  const caller = new AbortController();
  const result = app.bgModules.aiChat.getThreads(
    "memex",
    {},
    { signal: caller.signal },
  );
  await started.promise;
  caller.abort();

  await expect(result).rejects.toBe(caller.signal.reason);
  expect(searchSignal?.aborted).toBe(true);
});
