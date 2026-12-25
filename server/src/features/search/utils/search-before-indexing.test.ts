import { expect, test } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import { answerAsJev } from "./test-jev-answers";
import { createRecordedSearch } from "./test-recorded-search";

test.each([
  { name: "a text search", input: { searchMode: "lexical", limit: 10 } },
  {
    name: "a reranked search",
    input: { enableRerank: true, limit: 3, rerankWindow: 3 },
  },
] as const)(
  "$name finds an item that was not in the index the first time",
  async ({ input }) => {
    const { service } = answerAsJev({
      judge: (documents) => documents.map(() => true),
    });
    const { indexItem, library, reported, searchPage } =
      await createRecordedSearch(
        await createTestBackend(),
        undefined,
        service,
        { isIndexed: false },
      );
    // The recorded post and video name Claude Code.
    const search = async () => {
      const { results } = await searchPage({ query: "Claude Code", ...input });
      return results.map(({ id }) => id);
    };
    // A new process does not reuse its first search of a library.
    expect(await search()).toEqual([]);
    expect(await search()).toEqual([]);

    await Promise.all(library.map(indexItem));

    expect(await search()).toEqual(expect.arrayContaining(library.slice(0, 2)));
    expect(reported).toEqual([]);
  },
);
