import { Client } from "pg";
import { expect, it, onTestFinished } from "vitest";
import type { AutoTaggingBackfillTarget } from "@app/common/features/auto-tagging/types";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import {
  createContentBillingLogic,
  createContentBillingWorkflow,
} from "../../core/live/create-content-billing-workflow";
import { createPageInteractionsStorage } from "../../core/live/create-page-interactions-storage";
import {
  createAutoTaggingRequestLogic,
  createAutoTaggingRulesRequestLogic,
} from "../../core/live/request-logic-factories";
import { PostgresWorkOwnershipService } from "../../core/services/postgres-work-ownership-service";
import { createTestBackend } from "../../core/tests/api";
import { createCaller } from "../../core/tests/leaving-caller";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { ContentBodyStorage } from "../../content-bodies/storage/content-body-storage";
import { ViewsStorage } from "../../views/storage/views-storage";
import { TestAutoTaggingBackfillRunnerService } from "../services/test-auto-tagging-backfill-runner-service";
import { AutoTaggingStorage } from "../storage/auto-tagging-storage";
import { createAiPromptRulesKit } from "../testing/test-ai-prompt-rules";
import {
  listAutoTaggingRules,
  listAutoTaggingRulesOptions,
} from "./auto-tagging-rules";
import {
  enqueueAutoTaggingBackfill,
  enqueueAutoTaggingBackfillOptions,
} from "./enqueue-auto-tagging-backfill";
import {
  getAutoTaggingBackfillEstimate,
  getAutoTaggingBackfillEstimateOptions,
} from "./get-auto-tagging-backfill-estimate";
import {
  listAutoTaggingBackfillQueue,
  listAutoTaggingBackfillQueueOptions,
} from "./list-auto-tagging-backfill-queue";

const LIBRARY: AutoTaggingBackfillTarget = { type: "library" };

/** A library of two saved pages and one AI rule that can still tag them. */
async function createLibrary() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const kit = createAiPromptRulesKit(backend);
  const tagId = await kit.createTag(user, "Bread baking");
  const ruleId = await kit.createRule(user, {
    add_tag_ids: [tagId],
    ai_prompt: "Pages about baking bread",
  });
  for (const title of ["Sourdough", "Baguette"]) {
    await kit.addPage(user, title);
  }

  const open = () =>
    createCaller({
      backend,
      userId: user.id,
      buildDeps: (db) => {
        const contentBodies = new ContentBodyStorage({
          objectStorage: {} as never,
          openObjectReads: () => {
            throw new Error("The test pages have no stored body");
          },
        });
        return {
          storage: {
            autoTagging: new AutoTaggingStorage({ db }),
            contentBodies,
            pageInteractions: createPageInteractionsStorage({
              db,
              getServerTimestamp: () => Date.now(),
              contentBodies,
            }),
            views: new ViewsStorage({ db }),
          },
          services: {
            autoTaggingBackfillRunner:
              new TestAutoTaggingBackfillRunnerService(),
            workOwnership: new PostgresWorkOwnershipService({
              createClient: async () =>
                new Client({ connectionString: backend.stack.databaseUrl }),
              onError: (error) => {
                throw error;
              },
              idleCloseMs: 0,
            }),
          },
          contentBillingWorkflow: createContentBillingWorkflow(
            createContentBillingLogic({
              storage: {} as never,
              users: new UsersStorage({ storage: db }),
              selfHosted: false,
            }),
          ),
          autoTaggingWorkflow: createAutoTaggingRequestLogic(),
          autoTaggingRulesWorkflow: createAutoTaggingRulesRequestLogic(),
        };
      },
    });
  return { backend, user, ruleId, open };
}

type Library = Awaited<ReturnType<typeof createLibrary>>;
type Caller = ReturnType<Library["open"]>;

const estimate = ({ call }: Caller, { ruleId }: Library) =>
  call(
    getAutoTaggingBackfillEstimate,
    { rule_id: ruleId, target: LIBRARY },
    getAutoTaggingBackfillEstimateOptions,
  );
const enqueue = ({ call }: Caller, { ruleId }: Library) =>
  call(
    enqueueAutoTaggingBackfill,
    { rule_id: ruleId, target: LIBRARY },
    enqueueAutoTaggingBackfillOptions,
  );
const listQueue = ({ call }: Caller) =>
  call(listAutoTaggingBackfillQueue, {}, listAutoTaggingBackfillQueueOptions);
const listRules = ({ call }: Caller) =>
  call(listAutoTaggingRules, {}, listAutoTaggingRulesOptions);

it.each([
  {
    name: "the backfill estimate",
    read: estimate,
    // The rule and the library load together.
    queriesOfLeavingCaller: 2,
    answer: () => ({ eligibleCount: 2, estimateKind: "estimated" }),
  },
  {
    name: "the backfill queue",
    read: listQueue,
    queriesOfLeavingCaller: 1,
    answer: ({ ruleId }: Library) => ({
      items: [
        { ruleId, ruleName: "Bread baking" },
        { ruleId, ruleName: "Bread baking" },
      ],
      summary: { queued: 2, total: 2 },
    }),
  },
  {
    name: "the rule list",
    read: listRules,
    queriesOfLeavingCaller: 1,
    answer: ({ ruleId }: Library) => ({ rules: [{ id: ruleId }] }),
  },
])(
  "stops the read of $name when the caller leaves, and answers a caller that stays",
  async ({ read, queriesOfLeavingCaller, answer }) => {
    const library = await createLibrary();
    if (read === listQueue) await enqueue(library.open(), library);

    const leaving = library.open();
    const left = await leaving.leaveDuringFirstAnswer(() =>
      read(leaving, library),
    );
    expect(await left.outcome).toBeInstanceOf(RequestCancelledError);
    left.release();

    // A complete run takes longer than the rest of the released one.
    const staying = library.open();
    expect(await read(staying, library)).toMatchObject(answer(library));
    expect(staying.queries.length).toBeGreaterThan(queriesOfLeavingCaller);
    expect(leaving.queries).toHaveLength(queriesOfLeavingCaller);
  },
);

it.each([
  {
    name: "usage balance of an estimate",
    read: estimate,
    table: "user_profiles",
  },
  {
    name: "view rules of the rule list",
    read: listRules,
    table: "view_ai_filter_artifacts",
  },
])("ends the query for the $name with its caller", async ({ read, table }) => {
  const library = await createLibrary();
  const caller = library.open();

  const left = await caller.leaveDuringFirstAnswer(
    () => read(caller, library),
    table,
  );

  expect(await left.outcome).toBeInstanceOf(RequestCancelledError);
  expect(left.querySignal.aborted).toBe(true);
});

it("queues each page one time when the caller leaves during the submit", async () => {
  const library = await createLibrary();
  const caller = library.open();
  const left = await caller.leaveDuringFirstAnswer(() =>
    enqueue(caller, library),
  );
  expect(left.querySignal.aborted).toBe(false);
  left.release();

  expect(await left.outcome).toBe("answered");
  expect(await listQueue(library.open())).toMatchObject({
    summary: { queued: 2, total: 2 },
  });
});

it("fails the estimate for a rule whose stored relevance rubric is not valid", async () => {
  const library = await createLibrary();
  const { backend, user } = library;
  const { data: viewId } = await backend.serviceClient
    .rpc("create_view_with_ai", {
      p_user_id: user.id,
      p_title: "Bread",
      p_editor_scope: {
        version: 1,
        expression: { type: "aiFilter", aiFilterId: "baking" },
      },
      p_ai_filters: [
        {
          id: "baking",
          prompt: "Pages about baking bread",
          relevanceRubric: { version: 2 },
        },
      ],
    })
    .throwOnError();
  const { rows } = await backend.db.query<{ ruleId: string }>(
    `select auto_tagging_rule_id as "ruleId"
     from public.view_ai_filter_artifacts where view_id = $1`,
    [viewId],
  );
  const viewLibrary = { ...library, ...rows[0] };

  await expect(estimate(library.open(), viewLibrary)).rejects.toThrow(
    "Unsupported relevance rubric version",
  );
});

it("fails the estimate for a page whose search chunk lost its passage", async () => {
  const library = await createLibrary();
  const { backend, user } = library;
  await backend.db.query(
    `with page as (
       insert into public.content_entities (type, external_id, lifecycle_status, metadata)
       values ('web', $1, 'enrichment-done', '{"title": "Rye bread"}') returning id
     ), saved as (
       insert into public.user_content_entities (user_id, content_id, content_type)
       select $2, id, 'web' from page
     )
     insert into public.content_search_chunks
       (content_entity_id, strategy_key, strategy_version, chunk_type, ordinal, context_text)
     select id, 'page', 1, 'text', 0, 'Rye bread is' from page`,
    [
      `https://en.wikipedia.org/wiki/Rye_bread?test=${crypto.randomUUID()}`,
      user.id,
    ],
  );

  await expect(estimate(library.open(), library)).rejects.toThrow(
    "the passage of its primary anchor selector cannot be read",
  );
});
