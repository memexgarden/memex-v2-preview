import { expect, it, onTestFinished } from "vitest";
import type { ViewEntity } from "@app/common/features/views/types";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { runFunctionHandler } from "../../core/handlers/handler-effect";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { startGatedProxy } from "../../named-entities/utils/test-named-entity-library";
import {
  streamSearch,
  streamSearchOptions,
} from "../../search/handlers/stream-search";
import { parseEvents } from "../../search/utils/test-recorded-search";
import { executeViewSearch, executeViewSearchOptions } from "./index";

const scopeRead = "memex_search_view_expression_content_ids";
const relevanceRead = "view_ai_filter_classifications";

const relevanceRubric = {
  version: 1,
  notRelevantDescription: "Not about memory",
  levels: [1, 2, 3, 4, 5].map((score) => ({
    score,
    label: `Level ${score}`,
    description: `Memory at level ${score}`,
  })),
};

/**
 * A library of three pages. The view takes the two that its AI filter tagged,
 * and orders them by relevance.
 */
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
  const [low, high, untagged] = Array.from({ length: 3 }, () =>
    crypto.randomUUID(),
  );
  for (const [id, title] of [
    [low, "Attention Is All You Need"],
    [high, "The Memex"],
    [untagged, "Anna Karenina"],
  ]) {
    await backend.db.query(
      `insert into public.content_entities (id, type, user_id, metadata)
       values ($1, 'web', $2, $3::jsonb)`,
      [id, owner.id, JSON.stringify({ title })],
    );
    await backend.db.query(
      `insert into public.user_content_entities (user_id, content_id)
       values ($1, $2) on conflict do nothing`,
      [owner.id, id],
    );
  }
  for (const [id, score] of [
    [low, 1],
    [high, 5],
  ] as const) {
    await backend.db.query(
      `insert into public.user_content_entity_tags
         (user_id, content_entity_id, tag_id)
       select user_id, $2, tag_id
         from public.view_ai_filter_artifacts where view_id = $1`,
      [viewId, id],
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

  const { error } = await owner.client.rpc("set_view_public", {
    p_view_id: viewId,
    p_is_public: true,
  });
  expect(error).toBeNull();
  const visitor = await backend.createUser();

  const proxy = await startGatedProxy(backend);
  pointBackendCodeAtNamespace(backend);
  Object.assign(process.env, {
    MEMEX_API_URL: proxy.origin,
    MEMEX_PUBLIC_ORIGIN: proxy.origin,
    MEMEX_PUBLIC_API_URL: proxy.origin,
    QDRANT_URL: proxy.origin,
  });
  const depsOf = (userId: string, signal?: AbortSignal) => ({
    ...setupDatabaseDeps({ services: createTestBackendServices() }),
    userId,
    request: new Request(proxy.origin, { method: "POST", signal }),
    getApiUrl: () => proxy.origin,
  });
  const search = ({
    tagIds,
    signal,
  }: { tagIds?: string[]; signal?: AbortSignal } = {}) =>
    runFunctionHandler({
      handler: executeViewSearch,
      input: { viewId, tagIds },
      deps: depsOf(owner.id, signal),
      options: executeViewSearchOptions,
    });
  /** A signed-in account without own access opens the public view. */
  const streamAsVisitor = async ({ signal }: { signal?: AbortSignal } = {}) => {
    const response = await runFunctionHandler({
      handler: streamSearch,
      input: { query: "", viewIds: [viewId] },
      deps: depsOf(visitor.id, signal),
      options: streamSearchOptions,
    });
    return parseEvents(await response.text())[0];
  };
  return { ...proxy, low, high, search, streamAsVisitor };
}

const searches = [
  { name: "view search", kind: "search" },
  { name: "streamed search of a public view", kind: "streamAsVisitor" },
] as const;

it.each(searches)(
  "finds the pages of the view in a $name, the most relevant first",
  async ({ kind }) => {
    const { low, high, ...view } = await createRankedView();
    expect(await view[kind]()).toMatchObject({
      results: [
        { id: high, relevanceScore: 5 },
        { id: low, relevanceScore: 1 },
      ],
    });
  },
);

it.each(
  searches.flatMap((search) =>
    ["views", scopeRead, relevanceRead].map((read) => ({ ...search, read })),
  ),
)(
  "stops the $name at the open $read read when the caller leaves",
  async ({ kind, read }) => {
    const { holdRead, readHeld, readClosed, requests, ...view } =
      await createRankedView();
    holdRead(read);
    const controller = new AbortController();
    const outcome = view[kind]({ signal: controller.signal }).catch(
      (error: unknown) => error,
    );
    await readHeld;
    controller.abort();
    // The proxy never answers, so only the caller can end this read.
    await readClosed;
    expect(await outcome).toBeInstanceOf(RequestCancelledError);
    expect(requests.at(-1)).toBe(read);
  },
);

it("refuses a tag filter from outside the view", async () => {
  const { search, requests } = await createRankedView();
  await expect(search({ tagIds: [crypto.randomUUID()] })).rejects.toThrow(
    "View tag filters must stay within the view",
  );
  expect(requests).not.toContain(scopeRead);
});
