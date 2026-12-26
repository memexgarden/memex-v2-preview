import { Effect } from "effect";
import { Client } from "pg";
import { expect, it, onTestFinished } from "vitest";
import type { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import type { AiExecutionEvent } from "@app/common/features/ai-runtime/types";
import { PostgresWorkOwnershipService } from "~/features/core/services/postgres-work-ownership-service";
import { createTestBackend } from "~/features/core/tests/api";
import { createCaller } from "~/features/core/tests/leaving-caller";
import { RequestCancelledError } from "~/features/core/utils/boundary-effect";
import { enqueueAutoTaggingBackfill } from "../handlers/enqueue-auto-tagging-backfill";
import {
  listAutoTaggingBackfillQueue,
  listAutoTaggingBackfillQueueOptions,
} from "../handlers/list-auto-tagging-backfill-queue";
import { AutoTaggingStorage } from "../storage/auto-tagging-storage";
import {
  createAiPromptRulesKit,
  pointBackendCodeAtNamespace,
  ScriptedProviderRuntimeService,
} from "../testing/test-ai-prompt-rules";
import { AutoTaggingBackfillLogic } from "./auto-tagging-backfill-logic";

class GatedProviderRuntimeService extends ScriptedProviderRuntimeService {
  constructor(
    private readonly onClaimed: () => void,
    private readonly release: Promise<void>,
  ) {
    super((tasks) => ({
      type: "results",
      results: tasks.map(() => ({ confidence: 90, reason: "About bread." })),
    }));
  }

  override async executeTaskForUser(
    params: Parameters<ProviderRuntimeService["executeTaskForUser"]>[0],
  ): Promise<AsyncIterable<AiExecutionEvent>> {
    const stream = await super.executeTaskForUser(params);
    this.onClaimed();
    await this.release;
    return stream;
  }
}

it("keeps an active backfill claim when a queue status read is cancelled", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const kit = createAiPromptRulesKit(backend);
  const user = await backend.createUser();
  const pageId = await kit.addPage(user, "Sourdough");
  const tagId = await kit.createTag(user, "Bread baking");
  const ruleId = await kit.createRule(user, {
    add_tag_ids: [tagId],
    ai_prompt: "Pages about baking bread",
  });

  function createWorker(providerRuntime: ScriptedProviderRuntimeService) {
    const { deps } = kit.inProcessDeps({ user, providerRuntime });
    // Separate sessions exercise Postgres advisory locks across workers.
    deps.services.workOwnership = new PostgresWorkOwnershipService({
      createClient: async () =>
        new Client({ connectionString: backend.stack.databaseUrl }),
      onError: (error) => {
        throw error;
      },
      idleCloseMs: 0,
    });
    const logic = new AutoTaggingBackfillLogic({
      functionDeps: deps,
      concurrency: 1,
    });
    return { deps, logic, providerRuntime };
  }

  const openQueueReader = () =>
    createCaller({
      backend,
      userId: user.id,
      buildDeps: (db) => ({
        storage: {
          autoTagging: new AutoTaggingStorage({ db }),
        },
      }),
    });

  const listQueue = (caller: ReturnType<typeof openQueueReader>) =>
    caller.call(
      listAutoTaggingBackfillQueue,
      {},
      listAutoTaggingBackfillQueueOptions,
    );

  const claimed = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  onTestFinished(() => release.resolve());

  const active = createWorker(
    new GatedProviderRuntimeService(() => claimed.resolve(), release.promise),
  );
  const peer = createWorker(
    new ScriptedProviderRuntimeService((tasks) => ({
      type: "results",
      results: tasks.map(() => ({
        confidence: 90,
        reason: "Peer should not run.",
      })),
    })),
  );

  const { batchId } = await enqueueAutoTaggingBackfill(
    {
      rule_id: ruleId,
      target: { type: "content_entities", content_entity_ids: [pageId] },
    },
    active.deps,
  );

  const activeRun = Effect.runPromise(
    active.logic.processBackfill({ batchId, recovery: false }),
  );
  let claimedRowId: string;

  try {
    await Promise.race([
      claimed.promise,
      activeRun.then(() => {
        throw new Error("Backfill finished before reaching the claim gate");
      }),
    ]);

    const claimedRows = await kit.backfillRows(user);
    expect(claimedRows).toMatchObject([
      {
        content_entity_id: pageId,
        overall_status: "running",
        auto_tagging_status: "running",
        auto_tagging_attempts: 1,
        last_error_message: null,
      },
    ]);
    claimedRowId = claimedRows[0]!.id;

    const leaving = openQueueReader();
    const left = await leaving.leaveDuringFirstAnswer(() => listQueue(leaving));
    expect(await left.outcome).toBeInstanceOf(RequestCancelledError);
    expect(left.querySignal.aborted).toBe(true);
    expect(leaving.queries).toHaveLength(1);
    left.release();

    // A peer recovery pass must see the active advisory lock and skip the item.
    expect(
      await Effect.runPromise(
        peer.logic.processBackfill({ batchId, recovery: true }),
      ),
    ).toEqual({ completed: 0, failed: 0, skipped: 1 });
    expect(peer.providerRuntime.requests).toHaveLength(0);

    expect(await kit.backfillRows(user)).toMatchObject([
      {
        id: claimedRowId,
        content_entity_id: pageId,
        overall_status: "running",
        auto_tagging_status: "running",
        auto_tagging_attempts: 1,
        last_error_message: null,
      },
    ]);
    expect(await kit.contentTags(user, pageId)).toEqual([]);
    expect(await listQueue(openQueueReader())).toMatchObject({
      items: [
        {
          requestId: claimedRowId,
          ruleId,
          overallStatus: "running",
          autoTaggingStatus: "running",
        },
      ],
      summary: { running: 1, total: 1 },
    });
  } finally {
    release.resolve();
    await activeRun.catch(() => undefined);
  }

  expect(await activeRun).toEqual({ completed: 1, failed: 0, skipped: 0 });
  expect(active.providerRuntime.requests).toHaveLength(1);
  expect(peer.providerRuntime.requests).toHaveLength(0);
  expect(await kit.backfillRows(user)).toMatchObject([
    {
      id: claimedRowId,
      content_entity_id: pageId,
      overall_status: "completed",
      auto_tagging_status: "completed",
      auto_tagging_attempts: 1,
      last_error_message: null,
    },
  ]);
  expect(await kit.contentTags(user, pageId)).toEqual([
    { tag_id: tagId, confidence: 5, reason: "About bread." },
  ]);
  expect(await listQueue(openQueueReader())).toMatchObject({
    items: [
      {
        requestId: claimedRowId,
        ruleId,
        overallStatus: "completed",
        autoTaggingStatus: "completed",
      },
    ],
    summary: { completed: 1, total: 1 },
  });
}, 60_000);
