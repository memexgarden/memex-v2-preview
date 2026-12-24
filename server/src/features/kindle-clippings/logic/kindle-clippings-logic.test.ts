import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import type { SaveContentBatchOutput } from "@app/common/features/page-interactions/handlers/types";
import { KindleClippingsService } from "../services/kindle-clippings-service";
import { KindleClippingsLogic } from "./kindle-clippings-logic";

const COVER = "https://m.media-amazon.com/images/I/cover.jpg";
const image = (status = 200) =>
  new Response(null, { status, headers: { "content-type": "image/jpeg" } });

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

function createWorld(fetch: Fetch = async () => image()) {
  const requests: string[] = [];
  const saves: unknown[] = [];
  const warnings: unknown[] = [];
  const waits: Promise<unknown>[] = [];
  const lookups: unknown[] = [];
  const logic = new KindleClippingsLogic({
    services: {
      kindleClippings: new KindleClippingsService({
        fetch: ((url: string, init: RequestInit = {}) => {
          requests.push(init.method ?? "GET");
          return fetch(url, init);
        }) as typeof globalThis.fetch,
      }),
    },
    enrichBook: (entity) => {
      lookups.push(entity.title);
      return entity.title === "Lost"
        ? Effect.fail(new Error("no lookup"))
        : Effect.succeed({ isbn_13: ["9780141439518"], page_count: 480 });
    },
    edgeBackgroundTask: { waitUntil: (promise) => void waits.push(promise) },
  });
  const enrich = (books: object[], enrichBooks?: boolean) =>
    Effect.runPromise(
      logic.enrichBooks({
        payload: { books, enrich: enrichBooks } as never,
        userId: "reader",
        saveBatch: async (batch) => {
          saves.push(...batch.items);
          return { results: [] } as unknown as SaveContentBatchOutput;
        },
        logger: {
          warn: (message: string) => warnings.push(message),
        } as never,
      }),
    );
  return { enrich, lookups, requests, saves, waits, warnings };
}

it("looks each book up one time and saves the found books", async () => {
  const world = createWorld();

  const { books } = await world.enrich([
    { clientBookKey: "1", title: "Emma", kindle: { cover_url: COVER } },
    { clientBookKey: "2", title: "Emma" },
    { clientBookKey: "3", title: "Lost" },
  ]);
  await Promise.all(world.waits);

  expect(books).toMatchObject([
    { clientBookKey: "1", page_count: 480, cover_url: COVER },
    { clientBookKey: "2", page_count: 480 },
    { clientBookKey: "3", title: "Lost" },
  ]);
  expect(world.lookups).toEqual(["Emma", "Lost"]);
  expect(world.saves).toMatchObject([
    { data: { external_id: expect.stringContaining("9780141439518") } },
  ]);
  expect(world.warnings).toEqual([
    "Failed to enrich Kindle clipping book metadata",
  ]);
});

it("checks a cover again when the server refuses HEAD", async () => {
  const world = createWorld(async (_url, { method }) =>
    image(method === "HEAD" ? 405 : 206),
  );

  const { books } = await world.enrich(
    [{ clientBookKey: "1", title: "Emma", kindle: { cover_url: COVER } }],
    false,
  );

  expect(books).toMatchObject([{ cover_url: COVER }]);
  expect(world.requests).toEqual(["HEAD", "GET"]);
  expect(world.saves).toEqual([]);
});

it("stops the check of a cover that does not answer", async () => {
  vi.useFakeTimers();
  try {
    let request: AbortSignal | null | undefined;
    const world = createWorld((_url, { signal }) => {
      request = signal;
      return new Promise(() => {});
    });

    const result = world.enrich(
      [{ clientBookKey: "1", title: "Emma", kindle: { cover_url: COVER } }],
      false,
    );
    await vi.advanceTimersByTimeAsync(4_000);

    expect((await result).books[0]).not.toHaveProperty("cover_url");
    expect(request?.aborted).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});
