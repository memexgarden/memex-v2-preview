import type { NamedEntityQueryMention } from "@app/common/features/named-entities/types";
import { Effect } from "effect";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { resolveQueryNamedEntitiesEffect } from "./named-entity-search";
import { createSearchWorld } from "./test-search-world";

type Entity = { id: string; name: string; kind?: string; aliases?: string[] };

/** Finds the entities of a library that a query names. */
async function resolve(
  query: string,
  entities: Entity[],
  {
    choose,
    ...params
  }: {
    /** The model: the entity that it selects for the words, and how sure it is. */
    choose?: (text: string) => { namedEntityId: string; confidence: number };
    mentions?: NamedEntityQueryMention[];
    anchorGroups?: Array<{ key: string; exactTerms: string[]; weight: number }>;
  } = {},
) {
  const world = createSearchWorld({
    storage: {
      namedEntitiesQdrant: {
        matchQueryMentions: (input: {
          mentions: NamedEntityQueryMention[];
          permittedEntityIds: string[];
        }) =>
          Effect.succeed(
            input.mentions.flatMap((mention) =>
              entities
                .filter(({ id }) => input.permittedEntityIds.includes(id))
                .flatMap(({ id, name, aliases = [] }) =>
                  [name, ...aliases]
                    .filter(
                      (alias) =>
                        alias.toLowerCase() === mention.text.toLowerCase(),
                    )
                    .map((matchedAlias) => ({
                      mentionKey: mention.key,
                      namedEntityId: id,
                      matchedAlias,
                      matchMethod: "exact",
                      similarity: 1,
                    })),
                ),
            ),
          ),
      },
    },
    services: { typeSafe: { hasApiKey: () => choose != null } },
    runtime: {
      createScopedPageInteractionsStorage: () => ({
        getScopedNamedEntityIds: async () => entities.map(({ id }) => id),
        getNamedEntityQueryCandidates: async (input: {
          candidates: Array<Record<string, unknown>>;
        }) =>
          input.candidates.map(({ key, ...candidate }) => {
            const entity = entities.find(
              ({ id }) => id === candidate.named_entity_id,
            );
            return {
              ...candidate,
              mention_key: key,
              canonical_name: entity?.name,
              kind: entity?.kind ?? "person",
              context: "",
            };
          }),
      }),
    },
    workflow: {
      resolveNamedEntityAmbiguityJev: async ({ input }) =>
        input.cases.map(({ mention }) => ({
          mentionKey: mention.key,
          namedEntityId: null,
          confidence: 0,
          ...choose?.(mention.text),
        })) as never,
    },
  });
  const result = await Effect.runPromise(
    resolveQueryNamedEntitiesEffect({
      deps: world.deps(),
      userId: "user",
      queryText: query,
      filters: {} as never,
      allowModelResolution: true,
      ...params,
    }),
  );
  return {
    entities: result.plan.entities.map(
      ({ namedEntityId, text, role, confidence, anchorKeys }) => ({
        namedEntityId,
        text,
        role,
        confidence,
        ...(anchorKeys?.length ? { anchorKeys } : {}),
      }),
    ),
    reasons: Object.fromEntries(
      result.resolutions
        .filter(({ reason }) => reason !== "no_accessible_candidate")
        .map(({ mentionKey, status, reason }) => [
          result.mentions.find(({ key }) => key === mentionKey)?.text,
          reason ?? status,
        ]),
    ),
  };
}

beforeEach(() => {
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "service-key");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const JULIA = { id: "julia", name: "Julia Child" };
const CHILD = { id: "child", name: "Child", kind: "organization" };
const APPLE = { id: "apple", name: "Apple", kind: "organization" };

test("finds a full name and not the names inside it", async () => {
  expect(
    await resolve("bread by Julia Child", [JULIA, CHILD], {
      anchorGroups: [{ key: "a", exactTerms: ["Julia Child"], weight: 1 }],
    }),
  ).toEqual({
    entities: [
      {
        namedEntityId: "julia",
        text: "Julia Child",
        role: "subject",
        confidence: 0.98,
        anchorKeys: ["a"],
      },
    ],
    reasons: {
      "Julia Child": "resolved",
      Child: "covered_by_complete_name",
    },
  });
});

test("knows if the query wants a name, avoids it or compares with it", async () => {
  const { entities } = await resolve("instead of Julia Child", [JULIA]);
  expect(entities).toMatchObject([{ role: "reference" }]);

  const excluded = await resolve("bread without Julia Child", [JULIA]);
  expect(excluded.entities).toEqual([]);
  expect(excluded.reasons["Julia Child"]).toBe("excluded");
});

test("a common word is a name only when the model is sure", async () => {
  const sure = (confidence: number) => ({
    choose: () => ({ namedEntityId: "apple", confidence }),
  });

  expect((await resolve("Apple pie", [APPLE])).entities).toEqual([]);
  expect((await resolve("Apple pie", [APPLE], sure(0.8))).entities).toEqual([]);
  expect((await resolve("Apple event", [APPLE], sure(0.9))).entities).toEqual([
    { namedEntityId: "apple", text: "Apple", role: "subject", confidence: 0.9 },
  ]);
});

test("a product with another version number is another product", async () => {
  const product = { id: "gpt", name: "GPT", kind: "product" };

  expect((await resolve("GPT news", [product])).entities).toMatchObject([
    { namedEntityId: "gpt" },
  ]);
  expect((await resolve("GPT 5 news", [product])).entities).toEqual([]);
});

test("uses the names that the query rewrite found", async () => {
  const mention: NamedEntityQueryMention = {
    key: "m1",
    text: "Apple Inc",
    role: "subject",
    certainty: "likely",
    anchorKeys: [],
  };
  const company = { ...APPLE, aliases: ["Apple Inc"] };

  expect(
    (await resolve("news", [company], { mentions: [mention] })).entities,
  ).toMatchObject([{ namedEntityId: "apple", confidence: 0.98 }]);
  expect(
    (
      await resolve("news", [company], {
        mentions: [{ ...mention, certainty: "uncertain" }],
      })
    ).entities,
  ).toEqual([]);
});
