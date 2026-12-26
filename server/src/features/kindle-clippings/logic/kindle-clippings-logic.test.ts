import { readFileSync } from "node:fs";
import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { KindleClippingsService } from "../services/kindle-clippings-service";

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

it("looks each book up one time and saves the found books beside a broken record", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  const user = await backend.createUser();
  const warnings = installExpectedConsoleCallTracker([
    {
      id: "broken-record",
      method: "warn",
      messageIncludes: "Failed to enrich Kindle clipping book metadata",
      maxCalls: 1,
    },
  ]);
  const searches: unknown[] = [];
  const saves: Promise<unknown>[] = [];
  const services = createTestBackendServices();
  services.books.searchOpenLibrary = (search) =>
    Effect.sync(() => {
      if (JSON.stringify(search).includes("Ada")) return [null as never];
      searches.push(search);
      return docs;
    });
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
        { clientBookKey: "3", title: "Ada", authors: ["Ann Author"] },
      ],
    },
    deps,
  );
  await Promise.all(saves);

  const isbn = books[0]?.isbn_13?.[0];
  expect(isbn).toEqual(expect.any(String));
  expect(books[1]?.isbn_13).toEqual(books[0]?.isbn_13);
  expect(books[2]).toMatchObject({ title: "Ada" });
  warnings.assertExpectedCalls();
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
