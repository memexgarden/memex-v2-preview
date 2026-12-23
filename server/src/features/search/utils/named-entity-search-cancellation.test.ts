import { expect, onTestFinished, test } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";
import { createNamedEntityLibrary } from "../../named-entities/utils/test-named-entity-library";
import { resolveQueryNamedEntitiesEffect } from "./named-entity-search";

/** Looks for a name of a saved item, as a search does. */
async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const library = await createNamedEntityLibrary(backend);
  return {
    ...library,
    lookup: (signal?: AbortSignal) =>
      runBoundaryEffect(
        resolveQueryNamedEntitiesEffect({
          deps: library.depsOf(signal),
          userId: library.userId,
          queryText: "how Quest Nutrition started",
          filters: {
            tag_ids: [],
            contentTypes: [],
            timeRange: {},
            includeUserLibrary: true,
            tagMatchStrategy: "AND",
          },
          mentions: [
            {
              key: "m1",
              text: "Quest Nutrition",
              role: "subject",
              certainty: "likely",
              anchorKeys: [],
            },
          ],
          allowModelResolution: false,
        }),
        { signal },
      ),
  };
}

const reads = [
  "get_scoped_named_entity_ids",
  "batch",
  "search_named_entity_query_candidates",
];

test("finds a name in the scope of the search", async () => {
  const { lookup, entities, requests } = await setup();

  const { plan } = await lookup();

  const company = entities.find(({ name }) => name === "Quest Nutrition");
  expect(plan.entities).toMatchObject([
    { namedEntityId: company?.id, canonicalName: "Quest Nutrition" },
  ]);
  expect(requests).toEqual(reads);
});

test.each(reads)("a search that stops ends the read of %s", async (current) => {
  const { lookup, requests, holdRead, readHeld, readClosed } = await setup();
  holdRead(current);
  const client = new AbortController();
  const outcome = expect(lookup(client.signal)).rejects.toThrow(
    RequestCancelledError,
  );
  await readHeld;

  client.abort();

  await outcome;
  await readClosed;
  expect(requests).toEqual(reads.slice(0, reads.indexOf(current) + 1));
});
