import { Effect, Exit } from "effect";
import { Client } from "pg";
import { beforeAll, expect, it } from "vitest";
import type { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import type { AiExecutionEvent } from "@app/common/features/ai-runtime/types";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { PostgresWorkOwnershipService } from "../../core/services/postgres-work-ownership-service";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { createStopPoint, describeRequest } from "../../core/tests/stop-point";
import { enqueueAutoTaggingBackfill } from "../handlers/enqueue-auto-tagging-backfill";
import {
  createAiPromptRulesKit,
  pointBackendCodeAtNamespace,
  ScriptedProviderRuntimeService,
} from "../testing/test-ai-prompt-rules";
import { AutoTaggingBackfillLogic } from "./auto-tagging-backfill-logic";

let backend: TestBackend;
let kit: ReturnType<typeof createAiPromptRulesKit>;

beforeAll(async () => {
  backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
  // Recovery takes an item only with a database lock.
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  kit = createAiPromptRulesKit(backend);
  return () => backend.close();
});

/** Accepts each task, and answers only when the task is cancelled. */
class SilentProviderRuntimeService extends ScriptedProviderRuntimeService {
  readonly signals: AbortSignal[] = [];

  constructor(private readonly onTask: () => Promise<void>) {
    super(() => {
      throw new Error("This provider does not answer");
    });
  }

  override async executeTaskForUser(
    params: Parameters<ProviderRuntimeService["executeTaskForUser"]>[0],
  ): Promise<AsyncIterable<AiExecutionEvent>> {
    const signal = params.signal!;
    this.signals.push(signal);
    // The worker can be gone before the stop point has ended.
    this.onTask().catch(() => {});
    return {
      [Symbol.asyncIterator]: () => ({
        next: () =>
          new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason));
          }),
      }),
    };
  }
}

const breadProvider = () =>
  new ScriptedProviderRuntimeService((tasks) => ({
    type: "results",
    results: tasks.map(() => ({ confidence: 90, reason: "About bread." })),
  }));

async function queuePage(sharedPageId?: string) {
  const user = await backend.createUser();
  const pageId = sharedPageId ?? (await kit.addPage(user, "Sourdough"));
  if (sharedPageId) {
    await backend.db.query(
      `insert into public.user_content_entities (user_id, content_id, content_type)
         values ($1, $2, 'web')`,
      [user.id, sharedPageId],
    );
  }
  const tagId = await kit.createTag(user, "Bread baking");
  const ruleId = await kit.createRule(user, {
    add_tag_ids: [tagId],
    ai_prompt: "Pages about baking bread",
  });
  const { deps } = kit.inProcessDeps({
    user,
    providerRuntime: breadProvider(),
  });
  const { batchId } = await enqueueAutoTaggingBackfill(
    {
      rule_id: ruleId,
      target: { type: "content_entities", content_entity_ids: [pageId] },
    },
    deps,
  );

  const stopPoint = createStopPoint();
  const requests: string[] = [];
  const createWork = (
    providerRuntime: ScriptedProviderRuntimeService,
    recovery: boolean,
    afterTagWrite?: () => Promise<void>,
  ) => {
    const worker = kit.inProcessDeps({
      user,
      providerRuntime,
      fetch: async (input, init) => {
        const request = describeRequest(input, init);
        requests.push(request);
        await stopPoint.reach(request);
        const response = await fetch(input, init);
        if (request.startsWith("POST ") && request.includes(TAGS)) {
          await afterTagWrite?.();
        }
        await stopPoint.reach(`answer to ${request}`);
        return response;
      },
    });
    // A separate session exercises the Postgres lock across workers.
    if (recovery) {
      worker.deps.services.workOwnership = new PostgresWorkOwnershipService({
        createClient: async () =>
          new Client({ connectionString: backend.stack.databaseUrl }),
        onError: (error) => {
          throw error;
        },
        idleCloseMs: 0,
      });
    }
    const logic = new AutoTaggingBackfillLogic({
      functionDeps: worker.deps,
      concurrency: 1,
    });
    return {
      sentry: worker.sentry,
      work: logic.processBackfill({ batchId, recovery }),
    };
  };
  return {
    user,
    pageId,
    tagId,
    ruleId,
    requests,
    createWork,
    async stopDuringAiCall(recovery: boolean) {
      const silent = new SilentProviderRuntimeService(() =>
        stopPoint.reach("AI call"),
      );
      const { sentry, work } = createWork(silent, recovery);
      await stopPoint.runUntil(work, (point) => point === "AI call");
      return { sentry, signals: silent.signals };
    },
    stopAt: (
      work: Effect.Effect<unknown, unknown>,
      isStopPoint: (point: string) => boolean,
    ) => stopPoint.runUntil(work, isStopPoint),
    recover: (providerRuntime: ScriptedProviderRuntimeService) =>
      Effect.runPromise(createWork(providerRuntime, true).work),
  };
}

it("fails the page when its stored rule is not valid", async () => {
  const { user, pageId, ruleId, createWork } = await queuePage();
  await backend.db.query(
    `update public.user_auto_tagging_rules
        set text_queries = array[null]::text[], condition_expression = null
      where id = $1`,
    [ruleId],
  );

  const { result, sentry } = await withExpectedConsoleCalls({
    expectations: [
      {
        method: "warn",
        messageIncludes: "Auto-tagging failed without blocking save processing",
      },
    ],
    run: async () => {
      const { sentry, work } = createWork(breadProvider(), false);
      return { result: await Effect.runPromise(work), sentry };
    },
  });

  expect(result).toEqual({ completed: 0, failed: 1, skipped: 0 });
  expect(sentry.captured).toHaveLength(1);
  const { message } = sentry.captured[0]!.error as Error;
  expect(await kit.backfillRows(user)).toMatchObject([
    {
      content_entity_id: pageId,
      overall_status: "failed",
      auto_tagging_status: "failed",
      last_error_stage: "auto_tagging",
      last_error_message: message,
    },
  ]);
  expect(await kit.contentTags(user, pageId)).toEqual([]);
});

const TAGS = "/user_content_entity_tags";
const STAGE = "/rpc/memex_update_content_processing_request";
const breadTag = (tagId: string) => ({
  tag_id: tagId,
  confidence: 5,
  reason: "About bread.",
});

it("tags the page after more stops in the AI call than a page has runs", async () => {
  const page = await queuePage();

  for (const recovery of [false, true, true, true]) {
    const { sentry, signals } = await page.stopDuringAiCall(recovery);

    expect(sentry.captured).toEqual([]);
    // The provider must not go on with work that nobody waits for.
    expect(signals.map((signal) => signal.aborted)).toEqual([true]);
    expect(await kit.backfillRows(page.user)).toMatchObject([
      {
        content_entity_id: page.pageId,
        overall_status: "running",
        auto_tagging_status: "running",
        auto_tagging_attempts: 0,
        last_error_message: null,
      },
    ]);
  }

  expect(await page.recover(breadProvider())).toEqual({
    completed: 1,
    failed: 0,
    skipped: 0,
  });
  expect(await kit.backfillRows(page.user)).toMatchObject([
    { overall_status: "completed", auto_tagging_status: "completed" },
  ]);
  expect(await kit.contentTags(page.user, page.pageId)).toEqual([
    breadTag(page.tagId),
  ]);
}, 60_000);

it.each([
  ["before it stores the tags", ""],
  ["after it stored the tags", "answer to "],
])(
  "asks the AI one time when it stops %s",
  async (_name, prefix) => {
    const page = await queuePage();
    const provider = breadProvider();
    const isTagWrite = (request: string) =>
      request.startsWith("POST ") && request.includes(TAGS);

    await page.stopAt(
      page.createWork(provider, false).work,
      (point) =>
        point.startsWith(prefix) && isTagWrite(point.slice(prefix.length)),
    );

    expect(await kit.backfillRows(page.user)).toMatchObject([
      {
        overall_status: "completed",
        auto_tagging_status: "completed",
        auto_tagging_attempts: 1,
      },
    ]);
    expect(await page.recover(provider)).toEqual({
      completed: 0,
      failed: 0,
      skipped: 0,
    });
    expect(provider.requests).toHaveLength(1);
    expect(page.requests.filter(isTagWrite)).toHaveLength(1);
    expect(await kit.contentTags(page.user, page.pageId)).toEqual([
      breadTag(page.tagId),
    ]);
  },
  60_000,
);

it("skips recovery while the tag write response is pending past the stop limit", async () => {
  const page = await queuePage();
  const provider = breadProvider();
  const written = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const stop = new AbortController();
  const { work } = page.createWork(provider, false, () => {
    written.resolve();
    return resume.promise;
  });
  const result = Effect.runPromiseExit(work, { signal: stop.signal });
  try {
    await Promise.race([
      written.promise,
      result.then(() => {
        throw new Error("Backfill ended before writing the tags");
      }),
    ]);
    await withExpectedConsoleCalls({
      expectations: [
        {
          method: "warn",
          messageIncludes: "item still running at the stop limit",
        },
      ],
      run: async () => {
        stop.abort();
        expect(Exit.isFailure(await result)).toBe(true);
      },
    });
    expect(await kit.backfillRows(page.user)).toMatchObject([
      { overall_status: "running" },
    ]);
    expect(await page.recover(provider)).toEqual({
      completed: 0,
      failed: 0,
      skipped: 1,
    });
  } finally {
    resume.resolve();
    await backend.waitFor(
      async () =>
        (await kit.backfillRows(page.user))[0]?.overall_status === "completed",
      {
        description: "the original worker to finish the tag write",
        timeoutMs: 10_000,
      },
    );
  }
  expect(provider.requests).toHaveLength(1);
  expect(await kit.contentTags(page.user, page.pageId)).toEqual([
    breadTag(page.tagId),
  ]);
}, 60_000);

it("stores the failure of a page when it stops in that write", async () => {
  const page = await queuePage();
  const provider = new ScriptedProviderRuntimeService(() => ({
    type: "error",
    code: "provider_unavailable",
    message: "The provider is away",
  }));

  await withExpectedConsoleCalls({
    expectations: [
      {
        method: "warn",
        messageIncludes: "Auto-tagging failed without blocking save processing",
      },
    ],
    run: () =>
      page.stopAt(page.createWork(provider, false).work, (point) =>
        point.includes(STAGE),
      ),
  });

  expect(await kit.backfillRows(page.user)).toMatchObject([
    {
      overall_status: "failed",
      auto_tagging_attempts: 1,
      last_error_message: "The provider is away",
    },
  ]);
}, 60_000);

it("resumes only the backfill of one account when two share a page", async () => {
  const first = await queuePage();
  const second = await queuePage(first.pageId);
  await first.stopDuringAiCall(false);
  await second.stopDuringAiCall(false);

  await first.recover(breadProvider());

  expect(await kit.contentTags(first.user, first.pageId)).toEqual([
    breadTag(first.tagId),
  ]);
  expect(await kit.contentTags(second.user, first.pageId)).toEqual([]);
  expect(await kit.backfillRows(second.user)).toMatchObject([
    { overall_status: "running" },
  ]);
}, 60_000);
