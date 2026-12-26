import { Effect } from "effect";
import { Client } from "pg";
import { expect, it, onTestFinished } from "vitest";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { describeRequest } from "~/features/core/tests/stop-point";
import { PostgresWorkOwnershipService } from "~/features/core/services/postgres-work-ownership-service";
import { createTestBackend, type TestUser } from "~/features/core/tests/api";
import { enqueueAutoTaggingBackfill } from "../handlers/enqueue-auto-tagging-backfill";
import {
  createAiPromptRulesKit,
  pointBackendCodeAtNamespace,
  ScriptedProviderRuntimeService,
} from "../testing/test-ai-prompt-rules";
import { AutoTaggingBackfillLogic } from "./auto-tagging-backfill-logic";

it.each([
  "unchanged inputs",
  "changed content",
  "changed rule",
  "unfinished tag write",
  "concurrent accounts",
])(
  "recovers a backfill after owner loss with %s",
  recoverAfterOwnerLoss,
  60_000,
);

async function recoverAfterOwnerLoss(scenario: string) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const kit = createAiPromptRulesKit(backend);
  const user = await backend.createUser();
  const other = await backend.createUser();
  const pageId = await kit.addPage(user, "Sourdough");
  await backend.db.query(
    `insert into public.user_content_entities (user_id, content_id, content_type)
       values ($1, $2, 'web')`,
    [other.id, pageId],
  );

  function worker(reason: string, transport?: typeof fetch) {
    const providerRuntime = new ScriptedProviderRuntimeService((tasks) => ({
      type: "results",
      results: tasks.map(() => ({ confidence: 90, reason })),
    }));
    const { deps } = kit.inProcessDeps({
      user,
      providerRuntime,
      fetch: transport,
    });
    deps.services.workOwnership = new PostgresWorkOwnershipService({
      createClient: async () =>
        new Client({ connectionString: backend.stack.databaseUrl }),
      onError: (error) => {
        throw error;
      },
      idleCloseMs: 0,
    });
    return { deps, providerRuntime };
  }

  async function queue(account: TestUser) {
    const tagId = await kit.createTag(account, "Bread baking");
    const ruleId = await kit.createRule(account, {
      add_tag_ids: [tagId],
      ai_prompt: "Pages about baking bread",
    });
    const { deps } = kit.inProcessDeps({
      user: account,
      providerRuntime: first.providerRuntime,
    });
    const { batchId } = await enqueueAutoTaggingBackfill(
      {
        rule_id: ruleId,
        target: { type: "content_entities", content_entity_ids: [pageId] },
      },
      deps,
    );
    return { tagId, ruleId, batchId };
  }

  let disconnected = false;
  const first = worker("About bread.", async (input, init) => {
    const request = describeRequest(input, init);
    if (
      scenario === "unfinished tag write"
        ? request.startsWith("POST ") &&
          request.includes("/user_content_entity_tags")
        : request.includes("/rpc/memex_update_content_processing_request") &&
          request.includes('"auto_tagging_status":"completed"')
    ) {
      // The lost owner cannot retry the ACK or mark the request failed.
      disconnected = true;
    }
    if (disconnected) throw new TypeError("Database connection lost");
    return fetch(input, init);
  });
  const { tagId, ruleId, batchId } = await queue(user);
  const second = await queue(other);
  const otherRows = await kit.backfillRows(other);
  expect(otherRows).toMatchObject([{ overall_status: "queued" }]);

  const original = new AutoTaggingBackfillLogic({
    functionDeps: first.deps,
    concurrency: 1,
  });
  const outcome = await withExpectedConsoleCalls({
    expectations: [
      {
        method: "warn",
        messageIncludes: "Auto-tagging failed without blocking save processing",
      },
    ],
    run: () =>
      Effect.runPromise(original.processBackfill({ batchId, recovery: false })),
  });
  expect(outcome).toEqual({ completed: 0, failed: 1, skipped: 0 });
  const rows = await kit.backfillRows(user);
  expect(rows).toMatchObject([
    {
      content_entity_id: pageId,
      overall_status: "running",
      auto_tagging_status: "running",
      auto_tagging_attempts: 1,
    },
  ]);
  expect(await kit.contentTags(user, pageId)).toEqual(
    scenario === "unfinished tag write"
      ? []
      : [{ tag_id: tagId, confidence: 5, reason: "About bread." }],
  );
  if (scenario === "changed content") {
    await backend.db.query(
      "update public.content_entities set metadata = metadata - 'description' where id = $1",
      [pageId],
    );
  }
  if (scenario === "changed rule") {
    await backend.db.query(
      "update public.user_auto_tagging_rules set ai_prompt = $2, condition_expression = null where id = $1",
      [ruleId, "Pages about sourdough"],
    );
  }
  expect(first.providerRuntime.requests).toHaveLength(1);

  const next = worker("Sourdough is bread.");
  const recovery = new AutoTaggingBackfillLogic({
    functionDeps: next.deps,
    concurrency: 2,
  });
  expect(await Effect.runPromise(recovery.listUnfinishedBackfills())).toContain(
    batchId,
  );
  const recover = () =>
    Effect.runPromise(recovery.processBackfill({ batchId, recovery: true }));
  const concurrent = scenario === "concurrent accounts";
  const [recovered] = await Promise.all([
    recover(),
    concurrent &&
      Effect.runPromise(
        recovery.processBackfill({ batchId: second.batchId, recovery: true }),
      ),
  ]);
  expect(recovered).toEqual({ completed: 1, failed: 0, skipped: 0 });
  expect(await recover()).toEqual({ completed: 0, failed: 0, skipped: 0 });
  const changed = scenario === "changed content" || scenario === "changed rule";
  expect(next.providerRuntime.requests).toHaveLength(
    changed || concurrent ? 1 : 0,
  );
  if (changed) {
    expect(next.providerRuntime.tasks()).not.toEqual(
      first.providerRuntime.tasks(),
    );
  }
  const reason = changed ? "Sourdough is bread." : "About bread.";
  expect(await kit.backfillRows(user)).toMatchObject([
    {
      id: rows[0]!.id,
      overall_status: "completed",
      auto_tagging_status: "completed",
      auto_tagging_attempts: 2,
      last_error_message: null,
    },
  ]);
  expect(await kit.contentTags(user, pageId)).toEqual([
    { tag_id: tagId, confidence: 5, reason },
  ]);
  const result = await backend.db.query(
    `select result_payload->'autoTagging' as outcome
       from public.content_processing_requests where id = $1`,
    [rows[0]!.id],
  );
  expect(result.rows).toMatchObject([
    {
      outcome: {
        appliedTagIds: [tagId],
        aiEvaluations: [
          {
            ruleId,
            shouldApply: true,
            confidence: 5,
            reason,
          },
        ],
      },
    },
  ]);
  if (concurrent) {
    expect(next.providerRuntime.requests[0]!.userId).toBe(other.id);
    expect(await kit.contentTags(other, pageId)).toEqual([
      { tag_id: second.tagId, confidence: 5, reason: "Sourdough is bread." },
    ]);
    expect(await kit.backfillRows(other)).toMatchObject([
      { overall_status: "completed" },
    ]);
    return;
  }
  expect(await kit.contentTags(other, pageId)).toEqual([]);
  expect(await kit.backfillRows(other)).toEqual(otherRows);
}
