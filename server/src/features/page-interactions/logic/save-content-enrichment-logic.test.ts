/**
 * The enrichment of an accepted save when a write to its processing request
 * or the indexing after it fails. Logic, Storage and the database are real. The
 * doubles are calls to other functions. The first tests replace enrich-content,
 * which does the paid work. The tests of the indexing run enrich-content, lose
 * the call of auto-tag-content, and some replace index-content. The fetch of
 * the database client can also lose a write.
 */
import { loadFacebookPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type {
  EnrichContentInput,
  EnrichContentOutput,
  IndexContentInput,
} from "@app/common/features/cloud-functions/services/types";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { waitForContentProcessingStage } from "../../content-processing/utils/wait-for-content-processing-stage";
import { enrichContent } from "../../content-enrichment/handlers/enrich-content";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { indexContent } from "../../search/handlers/index-content";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
});

afterAll(() => backend.close());

type RequestWrite = Record<string, unknown>;

/** Saved content whose request waits for its enrichment. */
async function setup(
  failWrite: (write: RequestWrite) => boolean,
  content: { type: string; metadata: object } = { type: "web", metadata: {} },
  failedPath?: string,
) {
  const user = await backend.createUser({ initialize: false });
  const saved = await backend.db.query<{ id: string }>(
    `insert into public.content_entities (type, user_id, external_id, metadata)
     values ($1, $2, gen_random_uuid(), $3::jsonb) returning id`,
    [content.type, user.id, JSON.stringify(content.metadata)],
  );
  const contentEntityId = saved.rows[0]!.id;
  const request = await backend.db.query<{ id: string }>(
    `insert into public.content_processing_requests
       (user_id, content_entity_id, original_payload, current_stage,
        overall_status, fetch_status, fetch_attempts)
     values ($1, $2, '{}', 'fetch', 'running', 'completed', 1) returning id`,
    [user.id, contentEntityId],
  );
  const processingRequestId = request.rows[0]!.id;

  const services = {
    ...createTestBackendServices(),
    logger: new MemoryLoggerService(),
  };
  const context = setupDatabaseDeps({
    services,
    fetch: async (input, init) => {
      const sent = new Request(input, init);
      if (failedPath && sent.url.includes(failedPath)) {
        return Response.json({ message: "connection lost" }, { status: 500 });
      }
      const isRequestWrite =
        sent.url.includes("/rpc/memex_update_content_processing_request") ||
        (sent.method === "PATCH" &&
          sent.url.includes("/content_processing_requests"));
      if (isRequestWrite) {
        const body = (await sent.clone().json()) as RequestWrite;
        if (failWrite((body.p_patch as RequestWrite | undefined) ?? body)) {
          return Response.json({ message: "write failed" }, { status: 500 });
        }
      }
      return fetch(sent);
    },
  });
  const enriched: EnrichContentOutput = {
    success: true,
    updated: true,
    message: "enriched",
  };
  const provider = {
    calls: 0,
    /** The answer to each call; the last one repeats. */
    answers: [async () => enriched] as ((
      payload: EnrichContentInput,
    ) => Promise<EnrichContentOutput>)[],
  };
  const deps: FunctionHandlerDeps = {
    ...context,
    userId: user.id,
    isServiceRequest: true,
    request: new Request(backend.stack.apiUrl),
    getApiUrl: () => backend.stack.apiUrl,
  };

  return {
    deps,
    enriched,
    provider,
    enrich: (options: {
      bestEffort: boolean;
      waitForIndexing?: boolean;
      skipBilling?: boolean;
    }) =>
      runBoundaryEffect(
        context.pageInteractionsRuntimeWorkflow.enrichment.invokeEnrichContentFunction(
          {
            ...options,
            invokeEnrichment: (payload) => {
              const answer = provider.answers[provider.calls];
              provider.calls += 1;
              return (answer ?? provider.answers.at(-1)!)(payload);
            },
            contentEntityId,
            contentType: content.type,
            reason: "insert",
            processingRequestId,
          },
        ),
      ),
    async readRequest() {
      const { rows } = await backend.db.query(
        `select current_stage, overall_status, enrichment_status,
                last_error_stage, last_error_message,
                auto_tagging_status, auto_tagging_error
         from public.content_processing_requests where id = $1`,
        [processingRequestId],
      );
      return rows[0];
    },
  };
}

const completesEnrichment = (write: RequestWrite) =>
  write.enrichment_status === "completed";
const startsEnrichment = (write: RequestWrite) =>
  write.enrichment_status === "running";

it("does not repeat a finished enrichment when its result was not recorded", async () => {
  let failures = 1;
  const save = await setup(
    (write) => completesEnrichment(write) && failures-- > 0,
  );

  await expect(save.enrich({ bestEffort: true })).resolves.toMatchObject({
    success: true,
  });

  expect(save.provider.calls).toBe(1);
  expect(await save.readRequest()).toMatchObject({
    enrichment_status: "completed",
    last_error_message: null,
  });
}, 60_000);

it("shows a failed enrichment stage when its result can never be recorded", async () => {
  const save = await setup(completesEnrichment);

  await expect(save.enrich({ bestEffort: false })).rejects.toMatchObject({
    message: "write failed",
  });

  expect(save.provider.calls).toBe(1);
  expect(await save.readRequest()).toMatchObject({
    current_stage: "enrichment",
    overall_status: "failed",
    enrichment_status: "failed",
    last_error_stage: "enrichment",
  });
}, 60_000);

it("fails the request visibly when the enrichment cannot start", async () => {
  const save = await setup(startsEnrichment);

  await expect(save.enrich({ bestEffort: true })).resolves.toBeNull();

  expect(save.provider.calls).toBe(0);
  expect(await save.readRequest()).toMatchObject({
    overall_status: "failed",
    last_error_stage: "fetch",
    last_error_message: "write failed",
  });
}, 60_000);

it("still tries a failed enrichment three times", async () => {
  const save = await setup(() => false);
  save.provider.answers = [
    () => {
      throw new Error("provider threw");
    },
    () => Promise.reject(new Error("provider rejected")),
    async () => save.enriched,
  ];

  await expect(save.enrich({ bestEffort: true })).resolves.toMatchObject({
    success: true,
  });
  expect(save.provider.calls).toBe(3);
  expect(await save.readRequest()).toMatchObject({
    enrichment_status: "completed",
  });

  save.provider.calls = 0;
  save.provider.answers = [() => Promise.reject(new Error("no provider"))];
  await expect(save.enrich({ bestEffort: true })).resolves.toBeNull();
  expect(save.provider.calls).toBe(3);
  expect(await save.readRequest()).toMatchObject({
    overall_status: "failed",
    enrichment_status: "failed",
    last_error_message: "no provider",
  });
}, 60_000);

/**
 * An enriched post whose index cannot be stored, and whose auto-tagging call
 * is lost. The two run at the same time, so a test sets their order.
 */
async function setupFailedIndexing() {
  const post = loadFacebookPostFixture();
  const save = await setup(
    () => false,
    {
      type: "facebook",
      metadata: {
        text: post.expected.text,
        post_id: post.expected.postId,
        media: post.expected.imageUrls.map((url) => ({
          type: "image",
          original_url: url,
          description: post.derived.imageDescriptionsByUrl[url],
        })),
      },
    },
    "/persist_content_index_chunk_batch",
  );
  const { deps } = save;
  save.provider.answers = [
    (payload) => runBoundaryEffect(enrichContent(payload, deps)),
  ];
  return {
    ...save,
    enrichAndIndex(calls: {
      index: (
        runIndex: () => Promise<unknown>,
        requestId?: string,
      ) => Promise<unknown>;
      autoTag?: Promise<void>;
    }) {
      deps.invokeRegisteredFunction = (async (
        name: string,
        payload: IndexContentInput,
      ) => {
        if (name === "index-content") {
          return calls.index(
            () => indexContent(payload, deps),
            payload.processing_request_id,
          );
        }
        await calls.autoTag;
        throw new Error("tagging call lost");
      }) as never;
      return save.enrich({
        bestEffort: false,
        waitForIndexing: true,
        skipBilling: true,
      });
    },
    waitForFailedAutoTagging: () =>
      vi.waitFor(
        async () =>
          expect(await save.readRequest()).toMatchObject({
            auto_tagging_status: "failed",
          }),
        { timeout: 20_000 },
      ),
  };
}

const failedIndexing = {
  current_stage: "indexing",
  overall_status: "failed",
  last_error_stage: "indexing",
  last_error_message: "connection lost",
  auto_tagging_status: "failed",
  auto_tagging_error: "tagging call lost",
};

it("does not repeat a finished enrichment when the indexing after it failed", async () => {
  const save = await setupFailedIndexing();

  await expect(
    save.enrichAndIndex({
      index: async (runIndex) => {
        await save.waitForFailedAutoTagging();
        return runIndex();
      },
    }),
  ).rejects.toMatchObject({ message: "connection lost" });

  expect(save.provider.calls).toBe(1);
  expect(await save.readRequest()).toMatchObject(failedIndexing);
}, 60_000);

it("names the failed indexing when the auto-tagging fails after it", async () => {
  const save = await setupFailedIndexing();
  const indexed = Promise.withResolvers<void>();

  await expect(
    save.enrichAndIndex({
      index: async (runIndex) => {
        try {
          return await runIndex();
        } finally {
          indexed.resolve();
          await save.waitForFailedAutoTagging();
        }
      },
      autoTag: indexed.promise,
    }),
  ).rejects.toMatchObject({ message: "connection lost" });

  expect(await save.readRequest()).toMatchObject(failedIndexing);
}, 60_000);

it("names the auto-tagging when only that failed and the save waited", async () => {
  const save = await setupFailedIndexing();

  await expect(
    save.enrichAndIndex({
      index: async (_runIndex, requestId) => {
        await save.waitForFailedAutoTagging();
        await waitForContentProcessingStage({
          deps: save.deps,
          requestId,
          stage: "indexing",
        });
      },
    }),
  ).rejects.toMatchObject({ message: "tagging call lost" });

  expect(await save.readRequest()).toMatchObject({
    current_stage: "auto_tagging",
    overall_status: "failed",
    last_error_stage: "auto_tagging",
    last_error_message: "tagging call lost",
    auto_tagging_error: "tagging call lost",
  });
}, 60_000);

it("does not blame the failed auto-tagging for another failure", async () => {
  const save = await setupFailedIndexing();

  await expect(
    save.enrichAndIndex({
      index: async () => {
        await save.waitForFailedAutoTagging();
        throw new Error("index call lost");
      },
    }),
  ).rejects.toMatchObject({ message: "index call lost" });

  expect(await save.readRequest()).toMatchObject({
    current_stage: "enrichment",
    overall_status: "failed",
    last_error_stage: "enrichment",
    last_error_message: "index call lost",
    auto_tagging_error: "tagging call lost",
  });
}, 60_000);
