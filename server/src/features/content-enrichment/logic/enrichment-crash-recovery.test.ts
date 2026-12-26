import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { Client } from "pg";
import { expect, it, onTestFinished, vi } from "vitest";
import type { TranscriptBodyRef } from "@app/common/features/content-bodies/types";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { autoTagContent } from "../../auto-tagging/handlers/auto-tag-content";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { ContentProcessingStorage } from "../../content-processing/storage/content-processing-storage";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createContentProcessingRecoveryLogic } from "../../core/live/create-content-processing-recovery";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { PostgresWorkOwnershipService } from "../../core/services/postgres-work-ownership-service";
import { createTestBackend } from "../../core/tests/api";
import { startSelfHostedFunctionServer } from "../../core/tests/test-function-server";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import { ZERO_USAGE } from "../../core/tests/test-open-router-responses";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { invokeEnrichContentFunction } from "../../page-interactions/utils/invoke-enrich-content-function";
import { indexContent } from "../../search/handlers/index-content";
import { SearchStorage } from "../../search/storage/search-storage";
import { loadTiktokFixture } from "../../tiktok/testing/fixtures";
import { loadTweetVideoTranscriptFixture } from "../../twitter/testing/fixtures";
import { enrichContent } from "../handlers/enrich-content";
import { savedContent } from "./test-saved-content";

it("recovers a stored video transcript without paying again when the completion write is lost", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  // Install the self-hosted waitUntil owner before configuring the isolated database.
  const original = Reflect.get(globalThis, "EdgeRuntime");
  const logger = new MemoryLoggerService();
  const server = await startSelfHostedFunctionServer(logger);
  onTestFinished(async () => {
    await server.runtime.waitForBackgroundTasks();
    await server.close();
    vi.unstubAllEnvs();
    if (original === undefined)
      Reflect.deleteProperty(globalThis, "EdgeRuntime");
    else Reflect.set(globalThis, "EdgeRuntime", original);
  });
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  const owner = await backend.createUser();
  const other = await backend.createUser();
  const grant = await backend.serviceClient.rpc(
    "memex_patch_user_entitlements",
    {
      p_user_id: owner.id,
      p_set_usage_balance_payg_micros: 10_000_000,
      p_set_usage_balance_subscription_micros: 0,
    },
  );
  expect(grant.error).toBeNull();
  const saved = await savedContent.linkedInVideo();
  // Keep the post separate from the independent save of its author profile.
  const { media, text } = saved.metadata as { media: object[]; text: string };
  const id = randomUUID();
  const requestId = randomUUID();
  await backend.db.query(
    `insert into public.content_entities (id, type, external_id, user_id, metadata)
     values ($1, $2, $3, $4, $5)`,
    [id, saved.type, id, owner.id, { media, text }],
  );
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.content_processing_requests where id = $1",
      [requestId],
    );
    await backend.db.query(
      "delete from public.content_entities where id = $1",
      [id],
    );
  });
  await backend.db.query(
    "insert into public.user_content_entities (user_id, content_id) values ($1, $2)",
    [owner.id, id],
  );
  await backend.db.query(
    `insert into public.content_processing_requests
       (id, user_id, content_entity_id, content_type, original_payload,
        current_stage, overall_status, fetch_status, fetch_attempts)
     values ($1, $2, $3, $4, $5, 'fetch', 'running', 'completed', 1)`,
    [requestId, owner.id, id, saved.type, { data: { type: saved.type, id } }],
  );

  const { transcriptionResponse, transcriptSearchPhrase } =
    loadTweetVideoTranscriptFixture();
  let calls = 0;
  const transcription = {
    transcribeMediaUrl: async () => {
      calls++;
      return transcriptionResponse;
    },
  };
  const picture = {
    bytes: new Uint8Array(loadTiktokFixture().originCoverBytes),
    contentType: "image/jpeg",
  };
  const openRouter = new TestOpenRouterService();
  openRouter.setMockResponse("chat", {
    content: transcriptSearchPhrase,
    usage: ZERO_USAGE,
  });
  const work: Promise<unknown>[] = [];
  async function drainWork() {
    await server.runtime.waitForBackgroundTasks();
    while (work.length) await Promise.all(work.splice(0));
  }
  const tracked: string[] = [];
  const dispatched: unknown[] = [];
  const blocked: unknown[] = [];
  function startProcess(recovering: boolean): FunctionHandlerDeps {
    const services = createTestBackendServices({
      openRouter,
      overrides: {
        mediaTranscription: transcription,
        xaiSpeechToText: transcription,
      },
    });
    const context = setupDatabaseDeps({
      services: {
        ...services,
        logger,
        workOwnership: new PostgresWorkOwnershipService({
          createClient: async () =>
            new Client({ connectionString: backend.stack.databaseUrl }),
          onError: (error) => {
            throw error;
          },
          idleCloseMs: 0,
        }),
        images: {
          ...services.images,
          fetchRemoteImageAsset: async () => picture,
          fetchRemoteImageForAnalysis: () =>
            Effect.succeed({
              bytesBase64: Buffer.from(picture.bytes).toString("base64"),
              mimeType: picture.contentType,
            }),
          tryFetchTransformedImageAsset: () =>
            Effect.fail(new Error("No image transform")),
        },
        contentEnrichment: {
          optimizeRemoteImage: () =>
            Effect.fail(new Error("No image transform")),
          fetchRemoteImageAsset: async () => picture,
        },
      },
      fetch: async (input, init) => {
        const sent = new Request(input, init);
        if (
          !recovering &&
          (sent.url.includes("/rpc/memex_update_content_processing_request") ||
            (sent.method === "PATCH" &&
              sent.url.includes("/content_processing_requests")))
        ) {
          const body = (await sent.clone().json()) as {
            p_patch?: Record<string, unknown>;
            enrichment_status?: unknown;
          };
          const patch = body.p_patch ?? body;
          // After the disconnect even the failure handler cannot change the row.
          if (patch.enrichment_status === "completed" || blocked.length) {
            blocked.push(patch.enrichment_status);
            throw new TypeError("fetch failed");
          }
        }
        return fetch(sent);
      },
    });
    const deps: FunctionHandlerDeps = {
      ...context,
      userId: recovering ? null : owner.id,
      isServiceRequest: true,
      request: new Request(backend.stack.apiUrl),
      getApiUrl: () => backend.stack.apiUrl,
      backgroundTaskTracker: {
        track: ({ promise, functionName }) => {
          tracked.push(functionName);
          work.push(promise);
        },
      },
      invokeRegisteredFunction: async (name, payload, options) => {
        const caller = {
          ...deps,
          userId: options?.userId ?? null,
          backgroundTaskTracker:
            options?.backgroundTaskTracker ?? deps.backgroundTaskTracker,
        };
        if (name === "enrich-content") {
          return runBoundaryEffect(enrichContent(payload, caller));
        }
        // The first process stops before its background calls reach their handlers.
        if (!recovering) return;
        dispatched.push({
          name,
          caller: options?.userId,
          user: payload.user_id,
          request: payload.processing_request_id,
          entity: payload.entity_id ?? payload.content_entity_id,
        });
        if (name === "index-content") return indexContent(payload, caller);
        if (name === "auto-tag-content") return autoTagContent(payload, caller);
        throw new Error(name);
      },
    };
    return deps;
  }

  async function read() {
    const { rows } = await backend.db.query<{
      indexing_attempts: number;
      ref: TranscriptBodyRef;
      lifecycle_status: string;
      overall_status: string;
      enrichment_status: string;
      indexing_status: string;
      auto_tagging_status: string;
    }>(
      `select indexing_attempts, metadata #> '{media,0,transcript_ref}' as ref, lifecycle_status,
              overall_status, enrichment_status, indexing_status, auto_tagging_status
       from public.content_processing_requests r join public.content_entities e on e.id = r.content_entity_id
       where r.id = $1 and r.user_id = $2`,
      [requestId, owner.id],
    );
    return rows[0]!;
  }
  const first = startProcess(false);
  await expect(
    runBoundaryEffect(
      invokeEnrichContentFunction({
        deps: first,
        contentEntityId: id,
        contentType: saved.type,
        reason: "insert",
        processingRequestId: requestId,
        waitForEnrichment: true,
      }),
    ),
  ).rejects.toMatchObject({ message: expect.stringContaining("fetch failed") });
  await drainWork();
  expect(blocked[0]).toBe("completed");
  expect(blocked).toContain("failed");
  const before = await read();
  expect(before).toMatchObject({
    lifecycle_status: "enrichment-done",
    overall_status: "running",
    enrichment_status: "running",
    indexing_status: "pending",
    ref: { path: expect.any(String) },
  });
  onTestFinished(() =>
    first.storage.contentBodies.removeBodies([before.ref.path]),
  );
  expect(calls).toBe(1);
  expect(openRouter.chatCalls).toHaveLength(0);
  logger.entries.length = 0;
  tracked.length = 0;
  const next = startProcess(true);
  const readBody = (ref: TranscriptBodyRef) =>
    Effect.runPromise(next.storage.contentBodies.readBodyEffect(ref));
  expect(await readBody(before.ref)).toContain(transcriptSearchPhrase);

  // The test database also holds other suites' interrupted requests and embeddings.
  class OwnRequests extends ContentProcessingStorage {
    override listOldRequests() {
      return Effect.succeed<string[]>([]);
    }
    override listInterruptedRequests(
      ...args: Parameters<ContentProcessingStorage["listInterruptedRequests"]>
    ) {
      return super
        .listInterruptedRequests(...args)
        .pipe(Effect.map((rows) => rows.filter((row) => row.id === requestId)));
    }
  }
  class OwnSearch extends SearchStorage {
    override async listEntitiesWithPendingSearchChunkEmbeddings() {
      return (
        await super.listEntitiesWithPendingSearchChunkEmbeddings()
      ).filter((row) => row.entityId === id);
    }
  }
  const db = backend.serviceClient;
  const recovery = createContentProcessingRecoveryLogic({
    ...next,
    storage: {
      ...next.storage,
      contentProcessing: new OwnRequests({ db }),
      search: new OwnSearch({
        db,
        directQueries: next.storage.search.directQueries,
      }),
    },
  });
  const result = await Effect.runPromise(recovery.recover());
  const after = await read();
  await drainWork();

  expect.soft(openRouter.chatCalls).toHaveLength(1);
  expect.soft(calls).toBe(1);
  expect.soft(after).toMatchObject({
    indexing_attempts: 1,
    ref: before.ref,
    lifecycle_status: "indexing-done",
    overall_status: "completed",
    enrichment_status: "completed",
    indexing_status: "completed",
    auto_tagging_status: expect.stringMatching(/^(completed|skipped)$/),
  });
  expect(await readBody(after.ref)).toContain(transcriptSearchPhrase);
  expect
    .soft(
      logger.entries
        .filter((e) => e.level === "error")
        .map((e) => String(e.fields?.error)),
    )
    .toEqual([]);
  expect
    .soft(result)
    .toMatchObject({ resumedRequestCount: 1, failedRequestCount: 0 });
  expect(tracked).toEqual(
    expect.arrayContaining([
      "enrich-content",
      "index-content",
      "auto-tag-content",
    ]),
  );
  expect(dispatched).toHaveLength(2);
  expect(dispatched).toEqual(
    expect.arrayContaining(
      ["auto-tag-content", "index-content"].map((name) => ({
        name,
        caller: owner.id,
        user: owner.id,
        request: requestId,
        entity: id,
      })),
    ),
  );
  const owned = await owner.client
    .from("user_content_entities")
    .select("content_id")
    .eq("content_id", id);
  expect(owned).toMatchObject({ data: [{ content_id: id }], error: null });
  const library = await other.client
    .from("user_content_entities")
    .select("content_id")
    .eq("content_id", id);
  expect(library).toMatchObject({ data: [], error: null });
}, 60_000);
