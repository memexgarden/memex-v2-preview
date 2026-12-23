import { expect, test } from "vitest";
import { prepareSearchRequestBase } from "./prepare-search-request";
import { streamPreparedSearchEvents } from "./stream-prepared-search-events";

type Input = Parameters<typeof prepareSearchRequestBase>[1];

const TAGS = [
  { id: "tag-1", name: "Baking" },
  { id: "tag-2", name: "rye" },
];

/** Tag names match without regard to case, as they do in the database. */
const getTagIdsByName = async (_userId: string, names: string[]) =>
  TAGS.filter(({ name }) =>
    names.some((wanted) => wanted.toLowerCase() === name.toLowerCase()),
  );

const prepare = (
  input: Input,
  getTags: typeof getTagIdsByName = getTagIdsByName,
) =>
  prepareSearchRequestBase(
    {
      userId: "user",
      getTagIdsByName: getTags,
    },
    input,
  );

test("reads tags, people and sites from the words of a query", async () => {
  const prepared = await prepare({
    query: "sourdough #baking @Ada. site:Example.com",
    tagName: "Rye",
    tag_ids: ["tag-9"],
  });

  expect(prepared).toMatchObject({
    userId: "user",
    requiresServerSideSearchPrep: true,
    searchParams: {
      queryText: "sourdough @Ada.",
      peopleSearchTerms: ["ada"],
      filters: {
        tag_ids: ["tag-9", "tag-1", "tag-2"],
        siteDomains: ["example.com"],
      },
    },
  });
});

test("names each tag that does not exist", async () => {
  await expect(
    prepare({ query: "bread #baking #dough #oven" }),
  ).rejects.toThrow(
    'Could not resolve requested tags by exact name: "dough", "oven"',
  );
});

test("asks for all tags again when the store gives no names", async () => {
  const withoutNames = async () => [{ id: "tag-1" }] as typeof TAGS;

  await expect(
    prepare({ query: "", tagName: "baking" }, withoutNames),
  ).resolves.toMatchObject({
    searchParams: { filters: { tag_ids: ["tag-1"] } },
  });
  await expect(
    prepare({ query: "#baking #oven" }, withoutNames),
  ).rejects.toThrow('"baking", "oven"');
});

test.each([
  ["1767225600", 1767225600000],
  ["1767225600000", 1767225600000],
  ["2026-01-01T00:00:00.000Z", 1767225600000],
  ["  ", undefined],
  ["not a date", undefined],
])("reads the date %j", async (dateFrom, start) => {
  const { searchParams } = await prepare({ query: "", dateFrom });

  expect(searchParams.filters.timeRange?.start).toBe(start);
});

test("an exact time is stronger than a date in words", async () => {
  const { searchParams } = await prepare({
    query: "",
    dateFrom: "3. März 2026",
    dateTo: "3. März 2026",
    timeRange: { start: 5 },
  });

  expect(searchParams.filters.timeRange?.start).toBe(5);
  // The words have no time zone, so the day is in the zone of the machine.
  expect(
    new Date(searchParams.filters.timeRange?.end ?? 0).toDateString(),
  ).toBe("Tue Mar 03 2026");

  const exactEnd = await prepare({
    query: "",
    dateTo: "2026-01-01T00:00:00.000Z",
    timeRange: { end: 7 },
  });
  expect(exactEnd.searchParams.filters.timeRange?.end).toBe(7);
});

test("streams the results and then the end of the page", async () => {
  const prepared = await prepare({ query: "bread", offset: 20, limit: 10 });
  const options: unknown[] = [];
  const events = [];
  for await (const event of streamPreparedSearchEvents(
    {
      executePreparedSearch: async (_prepared, searchOptions) => {
        options.push(searchOptions);
        return {
          results: [{ id: "a" }, { id: "b" }] as never,
          extraEntities: [],
          referencesByContentEntityId: {
            a: { contentEntityIds: [{ id: "note" }], tagIds: ["tag-1"] },
          },
          chunkMatches: [],
          nextLibraryBrowseCursor: "next",
        };
      },
    },
    prepared,
  )) {
    events.push(event);
  }

  expect(options).toEqual([{ includeExtraEntities: false }]);
  expect(events).toEqual([
    {
      type: "results",
      results: [{ id: "a" }, { id: "b" }],
      referencesByResultId: {
        a: { contentEntityIds: [{ id: "note" }], tagIds: ["tag-1"] },
      },
      meta: {
        offset: 20,
        limit: 10,
        returnedCount: 2,
        nextLibraryBrowseCursor: "next",
      },
    },
    {
      type: "complete",
      meta: {
        offset: 20,
        limit: 10,
        returnedCount: 2,
        rerankApplied: false,
        usageMicrosCharged: 0,
        nextLibraryBrowseCursor: "next",
      },
    },
  ]);
});
