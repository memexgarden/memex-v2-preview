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

async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const library = await createNamedEntityLibrary(backend);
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

  const first = await search({ limit: 1 });
  expect(first).toMatchObject({
    options: [{ canonicalName: "Claude", associationCount: 2 }],
    hasMore: true,
  });
  if (first instanceof Response) throw new Error("Expected a page of names");
  expect(await search({ limit: 1, cursor: first.nextCursor })).toMatchObject({
    options: [{ canonicalName: "Quest Nutrition", associationCount: 1 }],
    hasMore: false,
  });
});

test("gives the names that a query matches", async () => {
  const { search } = await setup();

  expect(await search({ query: "Quest" })).toMatchObject({
    options: [{ canonicalName: "Quest Nutrition" }],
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
      search({ query: "Quest" }, client.signal),
    ).rejects.toThrow(RequestCancelledError);
    await readHeld;

    client.abort();

    await outcome;
    await readClosed;
    expect(requests).toEqual(reads.slice(0, reads.indexOf(current) + 1));
  },
);
