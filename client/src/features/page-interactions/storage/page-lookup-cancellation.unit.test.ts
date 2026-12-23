import { createClient } from "@supabase/supabase-js";
import { Cause, Effect, Exit } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { PageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { isAbortError } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { bindOperation } from "../utils/bind-operation";
import { getContentInfoByExternalId } from "../utils/content-entity-queries";
import type { OperationContext } from "../utils/operation-context";

// The page, its owner and its URL from server/database/seed/landing-demo-web-summary.sql.
const USER_ID = "11111111-1111-4111-8111-111111111111";
const PAGE_ID = "2e662ff2-5b94-5e7c-b3c7-9e7823d2cd49";
const PAGE_URL = "https://www.slatestarcodexabridged.com/Meditations-On-Moloch";
const EXTERNAL_ID = getContentIdForUrl(PAGE_URL);
const LIBRARY_ID = "6f0a4a52-6ab4-4a53-8f0c-6a3a2a9d3b11";

const page = {
  id: PAGE_ID,
  type: "web",
  user_id: USER_ID,
  external_id: EXTERNAL_ID,
  metadata: { url: PAGE_URL, title: "Meditations On Moloch" },
  lifecycle_status: "indexing-done",
  updated_at: "2026-05-05T04:17:10.055774+00:00",
};
const libraryRow = {
  id: LIBRARY_ID,
  user_id: USER_ID,
  content_id: PAGE_ID,
  created_at: "2026-05-05T04:17:09.962963+00:00",
  content_entities: page,
};
// The PostgREST answer when a value is not a UUID.
const DATABASE_ERROR = {
  code: "22P02",
  details: null,
  hint: null,
  message: 'invalid input syntax for type uuid: "user"',
};

type Answer = { body: unknown; status?: number };

/** Answers each read in turn. The read at `held` waits for `release()`. */
function setup(answers: Answer[], held = -1) {
  const reads: { url: URL; signal: AbortSignal | null | undefined }[] = [];
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  onTestFinished(() => release.resolve());
  const storage = createClient<CommonDatabase>(
    "http://127.0.0.1:54321",
    "local-anon-key",
    {
      auth: { persistSession: false },
      global: {
        fetch: async (input, init) => {
          const index = reads.length;
          reads.push({ url: new URL(String(input)), signal: init?.signal });
          if (index === held) {
            started.resolve();
            // Like a driver that has lost the ability to stop its request.
            await release.promise;
          }
          const answer = answers[index];
          if (!answer) throw new Error(`Unexpected read ${index}`);
          return Response.json(answer.body, { status: answer.status ?? 200 });
        },
      },
    },
  );
  return {
    pages: new PageInteractionsStorage({ storage }),
    reads,
    started: started.promise,
    release: release.resolve,
  };
}

const nextTask = () => new Promise<void>((resolve) => setImmediate(resolve));

async function expectStoppedAt(params: {
  held: number;
  answers: Answer[];
  read: (pages: PageInteractionsStorage) => Effect.Effect<unknown>;
}) {
  const { pages, reads, started, release } = setup(params.answers, params.held);
  const owner = new AbortController();
  const result = Effect.runPromiseExit(params.read(pages), {
    signal: owner.signal,
  });
  await started;
  owner.abort();
  const exit = await result;
  release();
  await nextTask();

  expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
    true,
  );
  expect(reads).toHaveLength(params.held + 1);
  expect(reads.at(-1)?.signal?.aborted).toBe(true);
}

async function expectNoReadAfterAbort(
  read: (pages: PageInteractionsStorage) => Effect.Effect<unknown>,
) {
  const { pages, reads } = setup([]);
  const stopped = AbortSignal.abort();

  await expect(runRpcRead(read(pages), stopped)).rejects.toBe(stopped.reason);
  await nextTask();
  expect(reads).toHaveLength(0);
}

describe("saved page lookup by external ID", () => {
  const read = (pages: PageInteractionsStorage) =>
    pages.findContentInUserLibraryByExternalIdEffect(EXTERNAL_ID, {
      user_id: USER_ID,
      includeFullText: false,
    });
  const tags = {
    content_entity_id: PAGE_ID,
    tag_ids: [],
    tag_ratings: {},
  };

  it("starts no read for an owner that has already stopped", () =>
    expectNoReadAfterAbort(read));

  it.each([
    ["page candidates", 0],
    ["first library row", 1],
    ["second library row", 2],
    ["tags", 3],
  ])("stops during the read of the %s", (_name, held) =>
    expectStoppedAt({
      held,
      read,
      // The user's own page ID is a lookup of its own, before this page.
      answers: [
        { body: [page] },
        { body: [] },
        { body: [libraryRow] },
        { body: [tags] },
      ],
    }),
  );

  it("stops during the alias lookup", () =>
    expectStoppedAt({ held: 1, read, answers: [{ body: [] }, { body: [] }] }));

  it.each([0, 1, 2, 3])(
    "still logs a refused read %i and answers undefined",
    async (refused) => {
      const report = vi.spyOn(console, "error").mockReturnValue();
      onTestFinished(() => report.mockRestore());
      const answers: Answer[] = [
        { body: [page] },
        { body: [] },
        { body: [libraryRow] },
        { body: [tags] },
      ];
      answers[refused] = { body: DATABASE_ERROR, status: 400 };
      const { pages, reads } = setup(answers);

      await expect(
        pages.findContentInUserLibraryByExternalId(EXTERNAL_ID, {
          user_id: USER_ID,
        }),
      ).resolves.toBeUndefined();
      expect(reads).toHaveLength(refused + 1);
      expect(report).toHaveBeenCalledExactlyOnceWith(
        "findContentInUserLibraryByExternalId error:",
        expect.objectContaining(DATABASE_ERROR),
      );
    },
  );

  it("returns the saved page", async () => {
    const { pages, reads } = setup([
      { body: [page] },
      { body: [] },
      { body: [libraryRow] },
      { body: [tags] },
    ]);
    const saved = await pages.findContentInUserLibraryByExternalId(
      EXTERNAL_ID,
      { user_id: USER_ID },
    );

    expect(saved).toMatchObject({ id: PAGE_ID, type: "web", tag_ids: [] });
    const lookups = reads
      .slice(1, 3)
      .map(({ url }) => url.searchParams.get("content_id"));
    expect(lookups[0]).not.toBe(lookups[1]);
    expect(lookups[1]).toBe(`eq.${PAGE_ID}`);
  });
});

describe("library entry lookup", () => {
  const read = (pages: PageInteractionsStorage) =>
    pages.findLibraryEntryIdEffect(PAGE_ID, USER_ID);
  const answers: Answer[] = [{ body: [] }, { body: [libraryRow] }];

  it("starts no read for an owner that has already stopped", () =>
    expectNoReadAfterAbort(read));

  it.each([
    ["library ID", 0],
    ["content ID", 1],
  ])("stops during the lookup by %s", (_name, held) =>
    expectStoppedAt({ held, read, answers }),
  );

  it.each([0, 1])("still hides a refused lookup %i", async (refused) => {
    const { pages, reads } = setup(
      answers.with(refused, { body: DATABASE_ERROR, status: 400 }),
    );

    await expect(
      pages.findLibraryEntryId(PAGE_ID, USER_ID),
    ).resolves.toBeUndefined();
    expect(reads).toHaveLength(refused + 1);
  });

  it("returns the library entry", async () => {
    const { pages } = setup(answers);

    await expect(pages.findLibraryEntryId(PAGE_ID, USER_ID)).resolves.toBe(
      LIBRARY_ID,
    );
  });

  it("keeps the structured database error of the raw lookup", async () => {
    const { pages } = setup([{ body: DATABASE_ERROR, status: 400 }]);

    await expect(
      pages.lookupUserLibraryRowByAnyId({
        userId: USER_ID,
        idOrContentId: PAGE_ID,
      }),
    ).rejects.toMatchObject(DATABASE_ERROR);
  });
});

describe("getContentInfoByExternalId", () => {
  it.each(["caller", "background module"] as const)(
    "does not call a page unsaved when the %s stops during the lookup",
    async (stopped) => {
      const { pages, reads, started, release } = setup([{ body: [] }], 0);
      const run = new AbortController();
      const caller = new AbortController();
      const context = {
        deps: {
          services: {
            auth: { getCurrentUser: async () => ({ uid: USER_ID }) },
          },
          storage: { pageInteractions: pages },
        },
        getRunSignal: () => run.signal,
        events: { emitDetached: () => {} },
      } as unknown as OperationContext;

      const result = bindOperation(context, getContentInfoByExternalId)
        .call(
          { rpcContext: { signal: caller.signal } },
          { externalId: EXTERNAL_ID, normalizedUrl: EXTERNAL_ID },
        )
        .then(
          (value) => ({ value }),
          (error: unknown) => ({ isAbort: isAbortError(error) }),
        );
      await started;
      (stopped === "caller" ? caller : run).abort();
      release();

      expect(await result).toEqual({ isAbort: true });
      await nextTask();
      expect(reads).toHaveLength(1);
    },
  );
});
