import { expect, it, vi } from "vitest";
import { serveContentSaves } from "@/features/global-ui-state/ui/test-fixtures/content-save-server";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  LIBRARY_ROUTES,
  createKindleImportBackgroundLogic,
  notebookPayload,
  userSettingsWithKindle,
} from "./test-kindle-import-background-logic";

const BOOK_DATA = "enrich-kindle-clippings-books";
const SAVE = "save-content-entity";
const BOOKS = ["audiobook", "book", "book", "book"];
const HIGHLIGHTS = ["annotation", "annotation"];

/** The first account has the Kindle import on. The second has no settings. */
async function setup() {
  const app = await setupSharedReadApp();
  const server = serveContentSaves(app);
  app.cloud.setMockResponse(BOOK_DATA, { books: [] });
  await app.storage.user.setUserSettings(
    app.first.user.id,
    userSettingsWithKindle({ enabled: true }),
  );
  const kindle = createKindleImportBackgroundLogic({
    app,
    fetchRoutes: { ...LIBRARY_ROUTES },
  });
  kindle.browser.notebookResponses.push(notebookPayload());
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
  ["the highlights", SAVE, 2, [...HIGHLIGHTS, ...BOOKS]],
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
  ]);
  expect(await app.savedTypes(second.user.id)).toEqual([]);
  expect(await app.storedSettings(first.user.id)).toMatchObject({
    kindleImport: { status: "success", lastSyncAt: expect.any(String) },
  });
});

it("does not schedule the next account with the settings of the last one", async () => {
  const app = await setup();
  const { logic, browser, captureError, deps } = app.kindle;
  deps.getCurrentUserProfile.mockResolvedValue({
    isAdmin: true,
    settings: { featureFlags: { config: { kindleImport: true } } },
  });
  const readSettings = app.storage.user.getUserSettings.bind(app.storage.user);
  vi.spyOn(app.storage.user, "getUserSettings").mockImplementationOnce(
    async (userId) => {
      const settings = await readSettings(userId);
      await app.switchTo(app.second);
      return settings;
    },
  );

  await logic.refreshForCurrentUser();

  expect(browser.alarms.size).toBe(0);
  expect(logic.state.settings).toBeNull();
  expect(captureError).not.toHaveBeenCalled();
});
