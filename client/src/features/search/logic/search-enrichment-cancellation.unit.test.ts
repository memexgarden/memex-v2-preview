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
