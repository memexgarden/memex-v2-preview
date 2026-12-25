import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import type { BookContentEntity } from "@app/common/features/page-interactions/types";
import type { OpenLibraryAuthorDoc, OpenLibraryDoc } from "../types";
import { attempt } from "../../core/utils/attempt";
import { BooksLogic } from "./books-logic";

type Book = Partial<BookContentEntity>;

/** Reads one recorded OpenLibrary response. */
function recorded(name: string): never[] {
  const url = new URL(
    `../services/testing/fixtures/openlibrary-${name}.json`,
    import.meta.url,
  );
  return JSON.parse(readFileSync(url, "utf8")).docs;
}

/** Answers each OpenLibrary request with the next recorded response. */
async function enrich(book: Book, fixtures: string[]) {
  const requests: unknown[] = [];
  const remaining = [...fixtures];
  const answer = async (request: unknown): Promise<never[]> => {
    requests.push(request);
    const fixture = remaining.shift();
    if (!fixture) {
      throw new Error(`Unexpected request: ${JSON.stringify(request)}`);
    }
    return recorded(fixture);
  };
  const patch = await new BooksLogic({
    books: {
      searchOpenLibrary: ({ query }) => attempt(() => answer(query)),
      searchOpenLibraryAuthors: ({ author }) =>
        attempt(() => answer({ searchAuthor: author })),
    },
  }).enrichBook(book);
  return {
    patch,
    requests: requests.map((request) => JSON.stringify(request)),
  };
}

const match = (
  work: string,
  edition: string,
  cover: number | null,
  reason: string,
) => ({
  cover_url: cover
    ? `https://covers.openlibrary.org/b/id/${cover}-L.jpg?default=false`
    : `https://covers.openlibrary.org/b/olid/${edition}-L.jpg?default=false`,
  open_library: {
    work_key: `/works/${work}`,
    edition_key: edition,
    match_reason: reason,
    ...(cover ? { cover_id: cover } : {}),
  },
});

describe("books found in recorded OpenLibrary responses", () => {
  test.each<[string, Book, string[], object, string[]]>([
    [
      "an ISBN",
      {
        title: "Designing Data-Intensive Applications",
        isbn_13: ["1-4493-7332-1"],
      },
      ["title-author-designing-data-intensive-applications"],
      match("OL19293745W", "OL59752345M", 8434671, "isbn"),
      ['{"q":"isbn:9781449373320"}'],
    ],
    [
      "an exact title and author",
      { title: "Kill It with Fire", authors: ["Marianne Bellotti"] },
      ["title-author-kill-it-with-fire"],
      match("OL24176408W", "OL59817401M", 10597716, "title_author"),
      ['{"title":"Kill It with Fire","author":"Marianne Bellotti"}'],
    ],
    [
      "a title with a trailing author",
      {
        title: "Outlive_ The Science and Art of Longevity - Peter Attia, MD",
        authors: ["Peter Attia, MD"],
      },
      [
        "title-author-outlive-science-art-longevity-peter-attia-md",
        "author-peter-attia-md-normalized",
        "query-outlive-science-art-longevity",
      ],
      match("OL28148070W", "OL40325734M", 14590549, "title_author_edition"),
      [
        '{"title":"Outlive The Science and Art of Longevity","author":"Peter Attia MD"}',
        '{"searchAuthor":"Peter Attia MD"}',
        '{"q":"Outlive The Science and Art of Longevity"}',
      ],
    ],
    [
      "a localized author name",
      { title: "Anna Karenina", authors: ["Leo Tolstoy"] },
      [
        "title-author-anna-karenina-leo-tolstoy",
        "author-leo-tolstoy",
        "query-anna-karenina-author-key-ol26783a",
        "query-anna-karenina",
      ],
      match("OL267096W", "OL22509336M", 10598462, "title_author_edition"),
      [
        '{"title":"Anna Karenina","author":"Leo Tolstoy"}',
        '{"searchAuthor":"Leo Tolstoy"}',
        '{"q":"Anna Karenina","authorKey":"OL26783A"}',
        '{"q":"Anna Karenina"}',
      ],
    ],
    [
      "a last-name-first author",
      { title: "On Having No Head", authors: ["Harding, Douglas"] },
      [
        "title-author-on-having-no-head-harding-douglas",
        "author-harding-douglas-normalized",
        "query-on-having-no-head",
      ],
      match("OL4035430W", "OL7349960M", 98039, "title_author_edition"),
      [
        '{"title":"On Having No Head","author":"Harding Douglas"}',
        '{"searchAuthor":"Harding Douglas"}',
        '{"q":"On Having No Head"}',
      ],
    ],
    [
      "an expanded title",
      { title: "If I Die in A Combat Zone", authors: ["Tim O'Brien"] },
      [
        "title-author-if-i-die-combat-zone-tim-o-brien-normalized",
        "author-tim-o-brien-normalized",
        "query-if-i-die-combat-zone",
      ],
      match("OL22428W", "OL7883505M", 382350, "title_author_edition"),
      [
        '{"title":"If I Die in A Combat Zone","author":"Tim O Brien"}',
        '{"searchAuthor":"Tim O Brien"}',
        '{"q":"If I Die in A Combat Zone"}',
      ],
    ],
    [
      "duplicates without a cover",
      {
        title: "Have Space Suit Will Travel",
        authors: ["Robert A. Heinlein"],
      },
      [
        "title-author-have-space-suit-will-travel-robert-a-heinlein-normalized",
        "author-robert-a-heinlein-normalized",
        "query-have-space-suit-will-travel-author-key-ol28641a",
        "query-have-space-suit-will-travel",
      ],
      match("OL59727W", "OL9595482M", 14630856, "title_author_edition"),
      [
        '{"title":"Have Space Suit Will Travel","author":"Robert A Heinlein"}',
        '{"searchAuthor":"Robert A Heinlein"}',
        '{"q":"Have Space Suit Will Travel","authorKey":"OL28641A"}',
        '{"q":"Have Space Suit Will Travel"}',
      ],
    ],
    [
      "a translated edition",
      { title: "HARRY POTTER & HÒN ĐÁ PHÙ THUỶ", authors: ["J. K. Rowling"] },
      [
        "title-author-harry-potter-hon-da-phu-thuy-j-k-rowling-normalized",
        "author-j-k-rowling-normalized",
        "query-harry-potter-hon-da-phu-thuy-author-key-ol23919a",
        "query-harry-potter-hon-da-phu-thuy",
      ],
      match("OL82563W", "OL23024206M", 14826421, "title_author_edition"),
      [
        '{"title":"HARRY POTTER HÒN ĐÁ PHÙ THUỶ","author":"J K Rowling"}',
        '{"searchAuthor":"J K Rowling"}',
        '{"q":"HARRY POTTER HÒN ĐÁ PHÙ THUỶ","authorKey":"OL23919A"}',
        '{"q":"HARRY POTTER HÒN ĐÁ PHÙ THUỶ"}',
      ],
    ],
    [
      "an edition title with the author in it",
      { title: "Tao Te Ching: By Lao Tzu - Illustrated", authors: ["Lao Tzu"] },
      [
        "title-author-tao-te-ching-by-lao-tzu-illustrated-normalized",
        "author-lao-tzu",
        "query-tao-te-ching-by-lao-tzu-illustrated-author-key-ol18293a",
        "query-tao-te-ching-by-lao-tzu-illustrated",
      ],
      match("OL40174115W", "OL54664200M", null, "title_author_edition"),
      [
        '{"title":"Tao Te Ching By Lao Tzu Illustrated","author":"Lao Tzu"}',
        '{"searchAuthor":"Lao Tzu"}',
        '{"q":"Tao Te Ching By Lao Tzu Illustrated","authorKey":"OL18293A"}',
        '{"q":"Tao Te Ching By Lao Tzu Illustrated"}',
      ],
    ],
    [
      "duplicate works that share an ISBN",
      {
        title: "The Art of Forgiveness, Lovingkindness, and Peace",
        authors: ["Jack Kornfield"],
      },
      ["title-author-art-of-forgiveness-lovingkindness-peace-normalized"],
      match("OL3953116W", "OL7850511M", 374051, "title_author_duplicate_isbn"),
      [
        '{"title":"The Art of Forgiveness Lovingkindness and Peace","author":"Jack Kornfield"}',
      ],
    ],
  ])(
    "matches %s",
    async (_name, book, fixtures, expected, expectedRequests) => {
      const { patch, requests } = await enrich(book, fixtures);
      expect(patch).toMatchObject(expected);
      expect(requests).toEqual(expectedRequests);
    },
  );
});

test("rejects a wrong author", async () => {
  const { patch } = await enrich(
    { title: "On Having No Head", authors: ["Paul Harding Douglas"] },
    [
      "title-on-having-no-head-author-paul-harding-douglas",
      "author-paul-harding-douglas",
      "query-on-having-no-head",
    ],
  );
  expect(patch).toEqual({});
});

test("does not search for a book with a website as its author", async () => {
  expect(
    await enrich(
      {
        title: "Designing Data-Intensive Applications",
        authors: ["en.wikipedia.org"],
      },
      [],
    ),
  ).toEqual({ patch: {}, requests: [] });
});

test("maps the whole metadata of an exact match", async () => {
  const { patch } = await enrich(
    { title: "Kill It with Fire", authors: ["Marianne Bellotti"] },
    ["title-author-kill-it-with-fire"],
  );
  expect(patch).toMatchInlineSnapshot(`
    {
      "authors": [
        "Marianne Bellotti",
      ],
      "categories": [
        "Mathematics",
        "Management",
        "Computer science",
        "Software engineering",
      ],
      "cover_url": "https://covers.openlibrary.org/b/id/10597716-L.jpg?default=false",
      "isbn_10": [
        "1718501188",
        "1718501196",
      ],
      "isbn_13": [
        "9781718501188",
        "9781718501195",
      ],
      "open_library": {
        "cover_id": 10597716,
        "edition_key": "OL59817401M",
        "match_confidence": "high",
        "match_reason": "title_author",
        "work_key": "/works/OL24176408W",
      },
      "page_count": 248,
      "published_at": 1609459200000,
      "publisher": "No Starch Press",
      "title": "Kill It with Fire",
    }
  `);
});

/** Answers every book search with the same recorded docs. */
async function enrichFrom(params: {
  book: Book;
  docs?: OpenLibraryDoc[];
  authors?: OpenLibraryAuthorDoc[];
}) {
  const authorKeys: string[] = [];
  const patch = await new BooksLogic({
    books: {
      searchOpenLibrary: ({ query }) =>
        Effect.sync(() => {
          if ("q" in query && query.authorKey) authorKeys.push(query.authorKey);
          return params.docs ?? [];
        }),
      searchOpenLibraryAuthors: () => Effect.succeed(params.authors ?? []),
    },
  }).enrichBook(params.book);
  return { patch, authorKeys };
}

const rowlings: OpenLibraryAuthorDoc[] = recorded("author-j-k-rowling");

test.each([
  ["the same name and many works", "J. K. Rowling", "OL23919A", ["OL23919A"]],
  ["the same name and no works", "J. K. Rowling", "OL16278610A", []],
  [
    "matching initials and many works",
    "Judith Rowling",
    "OL23919A",
    ["OL23919A"],
  ],
])(
  "searches by author key only for a likely author: %s",
  async (_name, author, key, expected) => {
    const { authorKeys } = await enrichFrom({
      book: {
        title: "The Casual Vacancy",
        authors: [author],
      },
      authors: rowlings.filter((doc) => doc.key === key),
    });
    expect(authorKeys).toEqual(expected);
  },
);

const headDocs: OpenLibraryDoc[] = recorded(
  "title-author-on-having-no-head-harding-douglas",
);

test.each(headDocs.map((doc) => doc.key))(
  "prefers the work with a matching edition: %s",
  async (key) => {
    const { patch } = await enrichFrom({
      book: { title: "On Having No Head", authors: ["Douglas Harding"] },
      docs: headDocs.map((doc) =>
        doc.key === key ? doc : { ...doc, editions: undefined },
      ),
    });
    expect(patch.open_library).toMatchObject({
      work_key: key,
      match_reason: "title_author_edition",
    });
  },
);

test.each([
  ["two more words", "Kill It", "high"],
  ["one more word", "Kill It with", "low"],
])("trusts a longer title with %s", async (_name, title, confidence) => {
  const { patch } = await enrichFrom({
    book: { title, authors: ["Marianne Bellotti"] },
    docs: recorded("title-author-kill-it-with-fire"),
  });
  expect(patch.open_library?.match_confidence).toBe(confidence);
});

test("a stop ends the open search and starts no other", async () => {
  const stop = new AbortController();
  const signals: AbortSignal[] = [];
  const logic = new BooksLogic({
    books: {
      searchOpenLibrary: () =>
        attempt(async (signal) => {
          signals.push(signal);
          stop.abort();
          return [];
        }),
      searchOpenLibraryAuthors: () => Effect.succeed(rowlings),
    },
  });

  await expect(
    logic.enrichBook(
      { title: "The Casual Vacancy", authors: ["J. K. Rowling"] },
      { signal: stop.signal },
    ),
  ).rejects.toThrow("Request cancelled");

  expect(signals.map((signal) => signal.aborted)).toEqual([true]);
});
