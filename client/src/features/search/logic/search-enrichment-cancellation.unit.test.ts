import { expect, it } from "vitest";
import {
  createSearchBackgroundHarness,
  first,
  USER,
} from "./test-search-background-module";

it.each([
  "enrichSearchResultsRelatedContent",
  "loadSearchResultNotePresence",
] as const)(
  "skips storage when %s is cancelled during account lookup",
  async (method) => {
    const lookup = Promise.withResolvers<typeof USER>();
    const started = Promise.withResolvers<void>();
    let initialized = false;
    const { client, storageCalls } = await createSearchBackgroundHarness({
      getCurrentUser: () => {
        if (!initialized) return Promise.resolve(USER);
        started.resolve();
        return lookup.promise;
      },
    });
    initialized = true;
    const caller = new AbortController();
    const read = client.search[method](
      { results: [first] },
      { signal: caller.signal },
    );
    await started.promise;
    caller.abort();
    lookup.resolve(USER);
    await expect(read).rejects.toMatchObject({ name: "AbortError" });
    await new Promise((resolve) => setTimeout(resolve));
    expect(storageCalls).toEqual([]);
  },
);

it.each(["getNamedEntityFilterOptions", "getWebDomainFilterOptions"] as const)(
  "starts no read when %s is cancelled during account lookup",
  async (method) => {
    const lookup = Promise.withResolvers<typeof USER>();
    const started = Promise.withResolvers<void>();
    let initialized = false;
    const { client, functionCalls, storageCalls } =
      await createSearchBackgroundHarness({
        getCurrentUser: () => {
          if (!initialized) return Promise.resolve(USER);
          started.resolve();
          return lookup.promise;
        },
      });
    initialized = true;
    const caller = new AbortController();
    const read = client.search[method](
      { query: "mozilla" },
      { signal: caller.signal },
    );
    await started.promise;
    caller.abort();
    lookup.resolve(USER);
    await expect(read).rejects.toMatchObject({ name: "AbortError" });
    await new Promise((resolve) => setTimeout(resolve));
    expect([...functionCalls, ...storageCalls]).toEqual([]);
  },
);

it("cancels the cloud read of the named entities with the caller", async () => {
  const signal = Promise.withResolvers<AbortSignal>();
  const { client } = await createSearchBackgroundHarness({
    functions: {
      "search-named-entity-filter-options": (
        _input: unknown,
        options: { signal: AbortSignal },
      ) => {
        signal.resolve(options.signal);
        return new Promise(() => {});
      },
    },
  });
  const caller = new AbortController();
  const read = client.search.getNamedEntityFilterOptions(
    { query: "mozilla" },
    { signal: caller.signal },
  );
  const cloudSignal = await signal.promise;
  expect(cloudSignal.aborted).toBe(false);
  caller.abort();
  await expect(read).rejects.toMatchObject({ name: "AbortError" });
  expect(cloudSignal.aborted).toBe(true);
});
