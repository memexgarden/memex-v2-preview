import { expect, onTestFinished, test } from "vitest";
import { runFunctionHandler } from "../../core/handlers/handler-effect";
import { createTestBackend } from "../../core/tests/api";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { createNamedEntityLibrary } from "../utils/test-named-entity-library";
import {
  searchNamedEntityFilterOptions,
  searchNamedEntityFilterOptionsOptions,
  type SearchNamedEntityFilterOptionsPayload,
} from "./search-named-entity-filter-options";

/** A user whose library names three people. The first name is the most frequent. */
async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const library = await createNamedEntityLibrary(backend, [
    "Ada Lovelace",
    "Grace Hopper",
    "Alan Turing",
  ]);
  return {
    ...library,
    search: (
      input: SearchNamedEntityFilterOptionsPayload,
      signal?: AbortSignal,
    ) =>
      runFunctionHandler({
        handler: searchNamedEntityFilterOptions,
        input,
        deps: library.depsOf(signal),
        options: searchNamedEntityFilterOptionsOptions,
      }),
  };
}

test("gives the names of a library in pages", async () => {
  const { search } = await setup();

  const first = await search({ limit: 2 });
  expect(first).toMatchObject({
    options: [
      { canonicalName: "Ada Lovelace", associationCount: 3 },
      { canonicalName: "Grace Hopper", associationCount: 2 },
    ],
    hasMore: true,
  });
  if (first instanceof Response) throw new Error("Expected a page of names");
  expect(await search({ limit: 2, cursor: first.nextCursor })).toMatchObject({
    options: [{ canonicalName: "Alan Turing" }],
    hasMore: false,
  });
});

test("gives the names that a query matches", async () => {
  const { search } = await setup();

  expect(await search({ query: "Grace" })).toMatchObject({
    options: [{ canonicalName: "Grace Hopper" }],
    hasMore: false,
  });
});

const reads = [
  "user_named_entities",
  "batch",
  "search_named_entity_filter_options",
];

test.each(reads)(
  "a client that leaves stops the read of %s",
  async (current) => {
    const { search, requests, holdRead, readHeld, readClosed } = await setup();
    holdRead(current);
    const client = new AbortController();
    const outcome = expect(
      search({ query: "Grace" }, client.signal),
    ).rejects.toThrow(RequestCancelledError);
    await readHeld;

    client.abort();

    await outcome;
    await readClosed;
    expect(requests).toEqual(reads.slice(0, reads.indexOf(current) + 1));
  },
);
