import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";
import { createPageInteractionsStorage } from "../../core/live/create-page-interactions-storage";
import { QdrantNamedEntitiesStorage } from "../../named-entities/storage/qdrant-named-entities-storage";
import { resolveQueryNamedEntitiesEffect } from "./named-entity-search";
import { createSearchWorld, TEST_USER } from "./test-search-world";

const julia = "bbbbbbbb-0000-4000-8000-000000000001";
const answers: Record<string, unknown> = {
  get_scoped_named_entity_ids: [{ named_entity_id: julia }],
  batch: {
    result: [
      {
        points: [
          {
            id: "1",
            payload: {
              named_entity_id: julia,
              alias: "Julia Child",
              normalized_alias: "julia child",
            },
          },
        ],
      },
    ],
  },
  search_named_entity_query_candidates: [
    {
      mention_key: "m1",
      named_entity_id: julia,
      canonical_name: "Julia Child",
      kind: "person",
      matched_alias: "Julia Child",
      match_method: "exact",
      similarity: 1,
      context: "",
    },
  ],
};
const reads = Object.keys(answers);

beforeEach(() => {
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "service-key");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Looks for a name with the real Storage. The answer of `hold` never comes. */
function setup(hold?: string) {
  const requests: string[] = [];
  const held: Array<AbortSignal | null | undefined> = [];
  const answer: typeof fetch = async (input, init) => {
    const target = new URL(String(input)).pathname.split("/").at(-1)!;
    requests.push(target);
    if (target !== hold) return Response.json(answers[target]);
    held.push(init?.signal);
    return new Promise<never>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () =>
        reject(new Error("The read stopped")),
      );
    });
  };
  vi.stubGlobal("fetch", answer);
  const world = createSearchWorld({
    runtime: {
      createScopedPageInteractionsStorage: (
        _deps: unknown,
        db: Parameters<typeof createPageInteractionsStorage>[0]["db"],
      ) =>
        createPageInteractionsStorage({
          db,
          getServerTimestamp: () => 0,
          contentBodies: {} as never,
        }),
    },
  });
  const deps = world.deps();
  deps.storage.namedEntitiesQdrant = new QdrantNamedEntitiesStorage({
    endpoint: "http://qdrant.test",
    collection: "aliases",
    memoryMode: "",
    fetchImpl: answer,
  });
  const lookup = (signal?: AbortSignal) =>
    runBoundaryEffect(
      resolveQueryNamedEntitiesEffect({
        deps,
        userId: TEST_USER,
        queryText: "bread by Julia Child",
        filters: {} as never,
        mentions: [
          {
            key: "m1",
            text: "Julia Child",
            role: "subject",
            certainty: "likely",
            anchorKeys: [],
          },
        ],
        allowModelResolution: false,
      }),
      { signal },
    );
  return { lookup, requests, held };
}

test("finds a name in the scope of the search", async () => {
  const { lookup, requests } = setup();

  const { plan } = await lookup();

  expect(plan.entities).toMatchObject([
    { namedEntityId: julia, canonicalName: "Julia Child" },
  ]);
  expect(requests).toEqual(reads);
});

test.each(reads)("a search that stops ends the read of %s", async (current) => {
  const { lookup, requests, held } = setup(current);
  const client = new AbortController();
  const outcome = expect(lookup(client.signal)).rejects.toThrow(
    RequestCancelledError,
  );
  await vi.waitFor(() => expect(held).toHaveLength(1));

  client.abort();

  await outcome;
  expect(held[0]?.aborted).toBe(true);
  await new Promise((resolve) => setImmediate(resolve));
  expect(requests).toEqual(reads.slice(0, reads.indexOf(current) + 1));
});
