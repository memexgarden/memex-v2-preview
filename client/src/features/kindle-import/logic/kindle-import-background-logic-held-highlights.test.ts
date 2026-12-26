import { Effect } from "effect";
import { expect, it } from "vitest";
import {
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { KindleImportNotebookDomResponse } from "../utils/messages";
import {
  FOCUSING_ILLUSION,
  LIBRARY_SEARCH_API_PREFIX,
  ORPHAN,
  REPETITION,
  createKindleImportBackgroundLogic,
  notebookDomResponse,
  userSettingsWithKindle,
} from "./test-kindle-import-background-logic";

runOnTestServer();

const LAST_SYNC = "2026-10-15T00:00:00.000Z";
const ONE_UNMATCHED =
  "1 Kindle highlight has no matching book and was not saved. The next sync tries it again.";

/** The tests of a file share the books, and each test has another account. */
const createBook = (title: string) => ({
  title,
  asin: `B0${crypto.randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
  marketplaceDomain: "amazon.com",
  sourceLabels: ["notebook_dom"],
});

async function setup(lastSyncAt: string | null = LAST_SYNC) {
  const app = await setupSharedReadApp();
  const { cloud, failRequests, sql, storage, first } = app;
  let goOnline = () => {};
  cloud.setMockResponse("enrich-kindle-clippings-books", { books: [] });
  await Effect.runPromise(
    storage.user.setUserSettings(
      first.user.id,
      userSettingsWithKindle({ enabled: true, lastSyncAt }),
    ),
  );
  /** Each browser keeps its own record of the saved highlights. */
  const openBrowser = async () => {
    const kindle = createKindleImportBackgroundLogic({
      app,
      fetchRoutes: {
        [LIBRARY_SEARCH_API_PREFIX]: {
          body: JSON.stringify({ itemsList: [] }),
        },
      },
    });
    await kindle.logic.initialize();
    return kindle;
  };
  let { logic, browser } = await openBrowser();
  const book = createBook("Thinking, Fast and Slow");
  const lateBook = createBook("A late arrival");
  // The Notebook page gives no dates.
  const highlight = {
    ...FOCUSING_ILLUSION,
    bookAsin: book.asin,
    createdAt: undefined,
    highlightId: crypto.randomUUID(),
  };
  const orphan = { ...ORPHAN, bookAsin: lateBook.asin };
  const readNotes = async () => {
    const { rows } = await sql.query<{ content: string }>(
      `select c.metadata->>'content' as content
         from public.user_content_entities u
         join public.content_entities c on c.id = u.content_id
        where u.user_id = $1 and c.type = 'annotation' order by c.id`,
      [first.user.id],
    );
    return rows.map(({ content }) => content);
  };
  return {
    app,
    highlight,
    orphan,
    readNotes,
    /** The page of Amazon answers after the start and before the result. */
    goOfflineAfterStart: () =>
      browser.service.sendNotebookDomRequest.mockImplementationOnce(
        async () => {
          goOnline = failRequests("user_profiles");
          return browser.notebookResponses.shift() as KindleImportNotebookDomResponse;
        },
      ),
    goOnline: () => goOnline(),
    async useAnotherBrowser() {
      ({ logic, browser } = await openBrowser());
    },
    async sync(
      annotations: unknown[],
      { hasLateBook = false, isFull = false } = {},
    ) {
      browser.notebookResponses.push(
        notebookDomResponse({
          books: hasLateBook ? [book, lateBook] : [book],
          annotations,
        }),
      );
      await logic.manualSync(isFull ? { mode: "full" } : undefined);
    },
    async readKindleSettings() {
      const { rows } = await sql.query<{
        settings: { kindleImport: Record<string, unknown> };
      }>("select settings from public.user_profiles where id = $1", [
        first.user.id,
      ]);
      return rows[0].settings.kindleImport;
    },
    editNote: () =>
      sql.query(
        `update public.content_entities c
            set metadata = jsonb_set(c.metadata, '{content}', $2::jsonb)
           from public.user_content_entities u
          where u.content_id = c.id and u.user_id = $1 and c.type = 'annotation'`,
        [
          first.user.id,
          JSON.stringify({
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "Edited in Memex" }],
              },
            ],
          }),
        ],
      ),
  };
}

it.each([LAST_SYNC, null])(
  "stores the matches and the message, and keeps the last sync time %s",
  async (lastSyncAt) => {
    const app = await setup(lastSyncAt);

    await app.sync([app.highlight, app.orphan]);

    expect(await app.readNotes()).toEqual([
      expect.stringContaining("Focusing illusion"),
    ]);
    expect(await app.readKindleSettings()).toMatchObject({
      status: "success",
      lastSyncAt,
      errorMessage: ONE_UNMATCHED,
    });
  },
  60_000,
);

it("stores the highlight when its book arrives, moves the sync time and keeps an edited note", async () => {
  const app = await setup();
  await app.sync([app.highlight, app.orphan]);
  await app.editNote();

  await app.sync([app.highlight, app.orphan], {
    hasLateBook: true,
  });

  const notes = await app.readNotes();
  expect(notes).toHaveLength(2);
  expect(notes).toContainEqual(expect.stringContaining("Edited in Memex"));
  const { lastSyncAt, errorMessage } = await app.readKindleSettings();
  expect(lastSyncAt).not.toBe(LAST_SYNC);
  expect(errorMessage).toBeNull();
}, 60_000);

it("keeps an edited note in the next sync after a complete one, also in another browser", async () => {
  const app = await setup();
  await app.sync([app.highlight]);
  await app.editNote();
  const edited = [expect.stringContaining("Edited in Memex")];

  await app.sync([app.highlight]);
  expect(await app.readNotes()).toEqual(edited);

  await app.useAnotherBrowser();
  await app.sync([app.highlight]);
  expect(await app.readNotes()).toEqual(edited);

  await app.sync([{ ...app.highlight, note: "A second note" }]);
  expect(await app.readNotes()).toEqual([
    expect.stringContaining("A second note"),
  ]);
}, 60_000);

it("stores each change on Amazon, also a change back to an earlier note", async () => {
  const app = await setup();
  const changed = { ...app.highlight, note: "A second note" };

  await app.sync([app.highlight, app.orphan]);
  await app.sync([changed, app.orphan]);
  expect(await app.readNotes()).toEqual([
    expect.stringContaining("A second note"),
  ]);

  await app.sync([app.highlight, app.orphan]);
  expect(await app.readNotes()).toEqual([
    expect.stringContaining("Focusing illusion"),
  ]);
}, 60_000);

it("keeps an edited note when the result of the sync before could not be saved", async () => {
  const app = await setup();
  app.goOfflineAfterStart();
  await expect(app.sync([app.highlight, app.orphan])).rejects.toThrow(
    "Failed to fetch",
  );
  app.goOnline();
  await app.editNote();

  await app.sync([app.highlight, app.orphan]);

  expect(await app.readNotes()).toEqual([
    expect.stringContaining("Edited in Memex"),
  ]);
}, 60_000);

it("stores every highlight again when the user asks for a full sync", async () => {
  const app = await setup();
  await app.sync([app.highlight, app.orphan]);
  await app.editNote();

  await app.sync([app.highlight, app.orphan], { isFull: true });

  expect(await app.readNotes()).toEqual([
    expect.stringContaining("Focusing illusion"),
  ]);
}, 60_000);

it("stores independent Notebook highlights for two accounts", async () => {
  const { app, highlight, sync, useAnotherBrowser } = await setup();
  await sync([highlight]);
  // Start with the shared book in both libraries so the test reaches the highlight save.
  await app.sql.query(
    `insert into public.user_content_entities(user_id, content_id)
     select $2, c.id from public.user_content_entities u
     join public.content_entities c on c.id = u.content_id
     where u.user_id = $1 and c.type = 'book'`,
    [app.first.user.id, app.second.user.id],
  );
  await app.switchTo(app.second);
  await Effect.runPromise(
    app.storage.user.setUserSettings(
      app.second.user.id,
      userSettingsWithKindle({ enabled: true }),
    ),
  );
  await useAnotherBrowser();
  await sync([highlight]);
  await sync([highlight], { isFull: true });
  const { rows } = await app.sql.query<{ id: string }>(
    `select c.id from public.user_content_entities u
       join public.content_entities c on c.id = u.content_id
       where u.user_id in ($1, $2)
         and (c.type = 'annotation' or c.external_id like 'kindle-selector:%')`,
    [app.first.user.id, app.second.user.id],
  );
  expect(rows).toHaveLength(4);
  expect(new Set(rows.map(({ id }) => id)).size).toBe(4);
}, 30_000);

it("keeps two Notebook quotes at the same location without Amazon highlight IDs", async () => {
  const { highlight, sync, readNotes } = await setup();
  const first = { ...highlight, highlightId: undefined };
  const second = { ...first, text: REPETITION.text };
  await sync([first, second]);
  await sync([second, first], { isFull: true });
  expect(await readNotes()).toHaveLength(2);
}, 30_000);
