import { expect, it, onTestFinished } from "vitest";
import type { ViewEntity } from "@app/common/features/views/types";
import { createSearchRuntimeWorkflow } from "../../core/live/create-search-runtime-workflow";
import { createViewsWorkflow } from "../../core/live/create-views-workflow";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createTestBackend } from "../../core/tests/api";
import { createCaller } from "../../core/tests/leaving-caller";
import { createTestBackendServices } from "../../core/tests/test-services";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { SharingStorage } from "../../sharing/storage/sharing-storage";
import { ViewReadAccessLogic } from "../logic/view-read-access-logic";
import { ViewsStorage } from "../storage/views-storage";
import { executeViewSearch, executeViewSearchOptions } from "./index";

const relevanceRubric = {
  version: 1,
  notRelevantDescription: "Not about memory",
  levels: [1, 2, 3, 4, 5].map((score) => ({
    score,
    label: `Level ${score}`,
    description: `Memory at level ${score}`,
  })),
};

/** A view that an AI filter orders by relevance, with a low and a high result. */
async function createRankedView() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const owner = await backend.createUser();
  const created = await backend.callFunction<{ view: ViewEntity }>(
    "create-view",
    {
      as: owner,
      body: {
        title: "Memory",
        scope: {
          version: 1,
          expression: { type: "aiFilter", aiFilterId: "memory" },
        },
        aiFilters: [{ id: "memory", prompt: "Memory", relevanceRubric }],
      },
    },
  );
  expect(created.status).toBe(200);
  const { view } = created.body;
  const viewId = view.id;
  const low = crypto.randomUUID();
  const high = crypto.randomUUID();
  for (const [id, score] of [
    [low, 1],
    [high, 5],
  ] as const) {
    await backend.db.query(
      `insert into public.content_entities (id, type, metadata)
       values ($1, 'web', $2::jsonb)`,
      [id, JSON.stringify({ title: "Attention Is All You Need" })],
    );
    await backend.db.query(
      `insert into public.view_ai_filter_classifications
         (user_id, view_id, ai_filter_id, auto_tagging_rule_id, content_entity_id,
          classification_revision, relevance_score, explanation)
       select user_id, view_id, ai_filter_id, auto_tagging_rule_id, $2,
              $3, $4, 'About memory'
         from public.view_ai_filter_artifacts where view_id = $1`,
      [viewId, id, view.aiFilters[0].relevanceRevision ?? view.revision, score],
    );
  }

  const searches: (string[] | undefined)[] = [];
  /** The search index is the outer boundary: it answers with the asked items. */
  const searchContentApi = async (input: { contentEntityIds?: string[] }) => {
    searches.push(input.contentEntityIds);
    return {
      results: (input.contentEntityIds ?? []).map((id) => ({
        id,
        type: "web",
      })),
      meta: { hasMore: false },
    };
  };
  const open = () =>
    createCaller({
      backend,
      userId: owner.id,
      buildDeps: (db) => {
        const storage = {
          views: new ViewsStorage({ db }),
          sharing: new SharingStorage({ db }),
        } as never;
        return {
          searchWorkflow: { searchContentApi },
          viewsWorkflow: createViewsWorkflow({
            db,
            storage,
            services: createTestBackendServices({ db }),
            viewReadAccess: new ViewReadAccessLogic({
              storage,
              getInvalidationListener: () => ({ isHealthy: () => false }),
            }),
            resolveViewExpressionContentEntityIds: async () => [low, high],
          }),
        };
      },
    });
  return { viewId, low, high, searches, open };
}

const streamed = createSearchRuntimeWorkflow({
  executeProviderRuntimeTask: undefined as never,
});

it.each([
  { name: "view search", handler: executeViewSearch },
  {
    name: "streamed search of a public view",
    handler: (
      input: Parameters<typeof executeViewSearch>[0],
      deps: FunctionHandlerDeps,
    ) => streamed.executeViewSearch(deps, input),
  },
])(
  "stops the $name when the caller leaves, and orders the results for a caller that stays",
  async ({ handler }) => {
    const { viewId, low, high, searches, open } = await createRankedView();
    const run = ({ call }: ReturnType<typeof open>) =>
      call(handler, { viewId }, executeViewSearchOptions);

    const leaving = open();
    const left = await leaving.leaveDuringFirstAnswer(() => run(leaving));
    expect(await left.outcome).toBeInstanceOf(RequestCancelledError);
    expect(left.querySignal.aborted).toBe(true);
    left.release();

    // A complete run takes longer than the rest of the released one.
    expect(await run(open())).toMatchObject({
      results: [
        { id: high, relevanceScore: 5 },
        { id: low, relevanceScore: 1 },
      ],
    });
    expect(searches).toEqual([[high, low]]);
    expect(leaving.queries).toHaveLength(1);
  },
);

it("refuses a tag filter from outside the view", async () => {
  const { viewId, searches, open } = await createRankedView();
  await expect(
    open().call(
      executeViewSearch,
      { viewId, tagIds: [crypto.randomUUID()] },
      executeViewSearchOptions,
    ),
  ).rejects.toThrow("View tag filters must stay within the view");
  expect(searches).toEqual([]);
});
