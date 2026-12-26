import { Effect } from "effect";
import { expect, it } from "vitest";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  setupSharedReadApp,
  runOnTestServer,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  LIBRARY_ROUTES,
  createKindleImportBackgroundLogic,
  notebookPayload,
  userSettingsWithKindle,
} from "./test-kindle-import-background-logic";

runOnTestServer();

const BOOK_DATA = "enrich-kindle-clippings-books";
const SAVE = "save-content-entity";
const BOOKS = ["audiobook", "book", "book", "book"];
const HIGHLIGHTS = ["annotation", "annotation"];
const SELECTORS = ["selector", "selector", "selector"];

/** The same books and highlights under Amazon IDs that no other test uses. */
function withOwnBooks<Data>(data: Data): Data {
  const run = crypto.randomUUID().slice(0, 4).toUpperCase();
  return JSON.parse(
    JSON.stringify(data).replace(
      /\bB0([0-9A-Z]{4})[0-9A-Z]{4}\b/g,
      `B0$1${run}`,
    ),
  );
}

/** The first account has the Kindle import on. The second has no settings. */
async function setup() {
  const app = await setupSharedReadApp();
  const server = watchCloudCalls(app);
  app.cloud.setMockResponse(BOOK_DATA, { books: [] });
  await Effect.runPromise(
    app.storage.user.setUserSettings(
      app.first.user.id,
      userSettingsWithKindle({ enabled: true }),
    ),
  );
  const source = withOwnBooks({
    routes: LIBRARY_ROUTES,
    notebook: notebookPayload(),
  });
  const kindle = createKindleImportBackgroundLogic({
    app,
    fetchRoutes: source.routes,
  });
  kindle.browser.notebookResponses.push(source.notebook);
  await kindle.logic.initialize();
  return {
    ...app,
    ...server,
    kindle,
    storedSettings: async (userId: string) => {
      const { rows } = await app.sql.query<{
        settings: Record<string, unknown> | null;
      }>("select settings from public.user_profiles where id = $1", [userId]);
      return rows[0].settings;
    },
  };
}

it.each([
  ["the book data", BOOK_DATA, 1, []],
  ["the books", SAVE, 1, BOOKS],
  ["the highlights", SAVE, 2, [...HIGHLIGHTS, ...BOOKS, ...SELECTORS]],
])(
  "stores nothing in an account that signs in during the request for %s",
  async (_name, request, index, savedByFirst) => {
    const app = await setup();
    const { kindle, first, second } = app;
    const untouched = await app.storedSettings(second.user.id);
    const answer = app.holdAnswer(request, index);
    const syncing = kindle.logic.manualSync();
    await answer.reached;
    await app.switchTo(second);
    answer.release();

    await Promise.allSettled([syncing]);
    expect(await app.savedTypes(second.user.id)).toEqual([]);
    expect(await app.storedSettings(second.user.id)).toEqual(untouched);
    expect(await app.savedTypes(first.user.id)).toEqual(savedByFirst);
    await expect(syncing).rejects.toThrow("Your account changed.");
    expect(kindle.captureError).toHaveBeenCalledTimes(1);
    expect(kindle.warn).not.toHaveBeenCalledWith(
      "Kindle import save attempt failed; retrying",
      expect.anything(),
    );
    expect(kindle.logic.state).toMatchObject({
      isSyncing: false,
      settings: null,
    });
  },
);

it("stores the books, then their highlights, and the result of a sync", async () => {
  const app = await setup();
  const { first, second } = app;

  await app.kindle.logic.manualSync();

  expect(app.calls).toEqual([BOOK_DATA, SAVE, SAVE]);
  expect(await app.savedTypes(first.user.id)).toEqual([
    ...HIGHLIGHTS,
    ...BOOKS,
    ...SELECTORS,
  ]);
  expect(await app.savedTypes(second.user.id)).toEqual([]);
  expect(await app.storedSettings(first.user.id)).toMatchObject({
    kindleImport: {
      status: "success",
      lastSyncAt: null,
      errorMessage: expect.stringContaining("no matching book"),
    },
  });
});
