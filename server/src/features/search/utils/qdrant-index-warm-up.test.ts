import { Effect } from "effect";
import { afterEach, expect, it } from "vitest";
import { QdrantSearchStorage } from "../storage/qdrant-search-storage";
import {
  beginForegroundSearch,
  warmQdrantLibrary,
} from "./qdrant-index-warm-up";
import { testQdrantHttp } from "./test-qdrant-http";

const createTestQdrantHttp = testQdrantHttp(
  (config) => new QdrantSearchStorage(config),
);
const endings: Array<() => void> = [];

afterEach(() => {
  for (const end of endings.splice(0)) end();
});

/** A warm-up that waits for the first answer of Qdrant. */
async function startWarmUp() {
  const asked = Promise.withResolvers<void>();
  const http = createTestQdrantHttp(() => {
    asked.resolve();
    return new Promise(() => {});
  });
  const caller = new AbortController();
  const result = Effect.runPromise(
    warmQdrantLibrary(http.storage, crypto.randomUUID(), caller.signal),
  );
  await asked.promise;
  return { ...http, caller, result };
}

it.each([
  {
    event: "a search starts",
    stop: () => void endings.push(beginForegroundSearch()),
  },
  {
    event: "the caller leaves",
    stop: (caller: AbortController) => caller.abort(),
  },
])("stops the request to Qdrant when $event", async ({ stop }) => {
  const { requests, signals, caller, result } = await startWarmUp();

  stop(caller);

  await expect(result).resolves.toBeUndefined();
  expect(signals.map((signal) => signal.aborted)).toEqual([true]);
  expect(requests).toHaveLength(1);
});

it("reports a failure of Qdrant", async () => {
  const { storage } = createTestQdrantHttp(
    () => new Response(null, { status: 500 }),
  );

  await expect(
    Effect.runPromise(
      warmQdrantLibrary(
        storage,
        crypto.randomUUID(),
        new AbortController().signal,
      ),
    ),
  ).rejects.toThrow("500");
});
