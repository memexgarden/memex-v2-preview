import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { BooksLogic } from "../../books/logic/books-logic";
import { KindleClippingsService } from "../services/kindle-clippings-service";
import { KindleClippingsLogic } from "./kindle-clippings-logic";

const COVER = "https://m.media-amazon.com/images/I/cover.jpg";
const BOOK = { title: "Kill It with Fire", authors: ["Marianne Bellotti"] };
const { docs } = JSON.parse(
  readFileSync(
    new URL(
      "../../books/services/testing/fixtures/openlibrary-title-author-kill-it-with-fire.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const image = (status = 200) =>
  new Response(null, { status, headers: { "content-type": "image/jpeg" } });

it("looks each book up one time and saves the found books", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  const user = await backend.createUser();
  const searches: unknown[] = [];
  const saves: Promise<unknown>[] = [];
  const services = createTestBackendServices();
  services.books.searchOpenLibrary = async (search) => {
    searches.push(search);
    return docs;
  };
  const context = setupDatabaseDeps({ services });
  const deps = {
    ...context,
    userId: user.id,
    request: new Request("https://memex.test/enrich-kindle-clippings-books"),
    invokeRegisteredFunction: async () => ({ success: true, updated: false }),
    backgroundTaskTracker: {
      track: ({ promise }: { promise: Promise<unknown> }) =>
        void saves.push(promise),
    },
  } as unknown as FunctionHandlerDeps;

  const { books } = await deps.kindleClippingsWorkflow.enrichBooks(
    {
      books: [
        { clientBookKey: "1", ...BOOK },
        { clientBookKey: "2", ...BOOK },
      ],
    },
    deps,
  );
  await Promise.all(saves);

  const isbn = books[0]?.isbn_13?.[0];
  expect(isbn).toEqual(expect.any(String));
  expect(books[1]?.isbn_13).toEqual(books[0]?.isbn_13);
  expect(searches).toHaveLength(1);
  const { rows } = await backend.db.query(
    `select e.type, e.external_id
       from public.user_content_entities l
       join public.content_entities e on e.id = l.content_id
      where l.user_id = $1`,
    [user.id],
  );
  expect(rows).toEqual([
    { type: "book", external_id: expect.stringContaining(isbn!) },
  ]);
}, 60_000);

it("keeps the other books when one provider record is broken", async () => {
  const warnings: unknown[] = [];
  const booksLogic = new BooksLogic({
    books: {
      searchOpenLibrary: async (search: object) =>
        JSON.stringify(search).includes("Ada") ? [null] : docs,
      searchOpenLibraryAuthors: async () => [],
    } as never,
  });
  const logic = new KindleClippingsLogic({
    services: {
      kindleClippings: new KindleClippingsService({
        fetch: async () => image(),
      }),
    },
    enrichBook: (book) => booksLogic.enrichBookEffect(book),
    edgeBackgroundTask: { waitUntil: () => {} },
  } as ConstructorParameters<typeof KindleClippingsLogic>[0]);

  const { books } = await Effect.runPromise(
    logic.enrichBooks({
      payload: {
        books: [
          { clientBookKey: "broken", title: "Ada", authors: ["Ann Author"] },
          { clientBookKey: "good", ...BOOK },
        ],
      },
      userId: null,
      saveBatch: async () => ({ results: [] }) as never,
      logger: {
        warn: (...entry: unknown[]) => warnings.push(entry),
      } as never,
    }),
  );

  expect(books[0]?.isbn_13).toBeUndefined();
  expect(books[1]?.isbn_13?.[0]).toEqual(expect.any(String));
  expect(warnings).toEqual([
    [
      "Failed to enrich Kindle clipping book metadata",
      {
        clientBookKey: "broken",
        title: "Ada",
        error: expect.any(TypeError),
      },
    ],
  ]);
});

it("checks a cover again when the server refuses HEAD", async () => {
  const methods: unknown[] = [];
  const service = new KindleClippingsService({
    fetch: async (_url, init) => {
      methods.push(init?.method ?? "GET");
      return image(init?.method === "HEAD" ? 405 : 206);
    },
  });

  await expect(
    Effect.runPromise(service.isReachableImageUrl(COVER)),
  ).resolves.toBe(true);
  expect(methods).toEqual(["HEAD", "GET"]);
});

it("stops the check of a cover that does not answer", async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  let request: AbortSignal | null | undefined;
  const service = new KindleClippingsService({
    fetch: (_url, init) => {
      request = init?.signal;
      return new Promise(() => {});
    },
  });

  const result = Effect.runPromise(service.isReachableImageUrl(COVER));
  await vi.advanceTimersByTimeAsync(4_000);

  await expect(result).resolves.toBe(false);
  expect(request?.aborted).toBe(true);
});
