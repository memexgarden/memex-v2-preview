import { Effect, Fiber } from "effect";
import { beforeAll, expect, it } from "vitest";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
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

/** An AI provider that takes the task and does not answer. */
class SilentProviderRuntimeService extends ScriptedProviderRuntimeService {
  private readonly asked = Promise.withResolvers<void>();
  readonly firstTask = this.asked.promise;

  constructor() {
    super(() => {
      throw new Error("This provider does not answer");
    });
  }

  override executeTaskForUser(): Promise<never> {
    this.asked.resolve();
    return new Promise(() => undefined);
  }
}

const breadProvider = () =>
  new ScriptedProviderRuntimeService((tasks) => ({
    type: "results",
    results: tasks.map(() => ({ confidence: 90, reason: "About bread." })),
  }));

/** One saved page in the queue of a backfill. */
async function queuePage() {
  const user = await backend.createUser();
  const pageId = await kit.addPage(user, "Sourdough");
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

  /** The work of one background worker process. */
  const startWorker = (
    providerRuntime: ScriptedProviderRuntimeService,
    recovery: boolean,
  ) => {
    const worker = kit.inProcessDeps({ user, providerRuntime });
    const logic = new AutoTaggingBackfillLogic({
      functionDeps: worker.deps,
      concurrency: 1,
    });
    return {
      sentry: worker.sentry,
      fiber: Effect.runFork(logic.processBackfill({ batchId, recovery })),
    };
  };
  return { user, pageId, tagId, ruleId, startWorker };
}

it("fails the page when its stored rule is not valid", async () => {
  const { user, pageId, ruleId, startWorker } = await queuePage();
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
      const worker = startWorker(breadProvider(), false);
      return {
        result: await Effect.runPromise(Fiber.join(worker.fiber)),
        sentry: worker.sentry,
      };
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

it("tags the page after a restart when the worker stopped during the AI call", async () => {
  const { user, pageId, tagId, startWorker } = await queuePage();
  const silent = new SilentProviderRuntimeService();
  const stopped = startWorker(silent, false);
  await silent.firstTask;
  await Effect.runPromise(Fiber.interrupt(stopped.fiber));

  expect(stopped.sentry.captured).toEqual([]);
  expect(await kit.backfillRows(user)).toMatchObject([
    {
      content_entity_id: pageId,
      overall_status: "running",
      auto_tagging_status: "running",
      last_error_message: null,
    },
  ]);

  const restarted = startWorker(breadProvider(), true);
  expect(await Effect.runPromise(Fiber.join(restarted.fiber))).toEqual({
    completed: 1,
    failed: 0,
    skipped: 0,
  });
  expect(await kit.backfillRows(user)).toMatchObject([
    { overall_status: "completed", auto_tagging_status: "completed" },
  ]);
  expect(await kit.contentTags(user, pageId)).toEqual([
    { tag_id: tagId, confidence: 5, reason: "About bread." },
  ]);
});
