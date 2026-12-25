import { readFileSync } from "node:fs";
import { expect, it, onTestFinished, vi } from "vitest";
import { parseKindleClippingsText } from "@/features/kindle-clippings/utils/kindle-clippings";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import { openErrorBox } from "@/features/in-page-ui/ui/error-box/test-error-box";
import { DashboardBootLogic } from "./dashboard-boot-logic";
import { DashboardKindleClippingsImportOverlayLogic } from "./dashboard-kindle-clippings-import-overlay-logic";
import {
  STORED_IMPORT,
  newIsbn,
  setupKindleImportApp,
} from "./test-kindle-import-app";
import { runOnTestServer } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";

runOnTestServer();

const SAVE = "save-content-entity";
/** Two books of a real Kindle export. The README of the folder names its source. */
const REAL_CLIPPINGS = parseKindleClippingsText(
  readFileSync(
    new URL(
      "../../../../../testing/e2e/files/walden-tom-sawyer-my-clippings.txt",
      import.meta.url,
    ),
    "utf8",
  ),
);

/** One book with one highlight. The real import and background save them. */
async function setup() {
  const app = await setupKindleImportApp();
  const server = watchCloudCalls(app);
  const { bgModules, globalLogic, uiCapabilities } = app;
  return {
    ...app,
    ...server,
    uiContext: {
      events: globalLogic.events,
      services: app.uiServices,
      uiCapabilities,
      bgModules,
      globalLogic,
    },
    captured: () =>
      app.capturedErrors.filter((event) => event.type === "captureError"),
  };
}

type App = Awaited<ReturnType<typeof setup>>;

async function importFromOverlay(
  { storedImport, uiContext, uiCapabilities, bgModules, globalLogic }: App,
  parsed = storedImport.parsed,
) {
  const previousManualImport =
    await bgModules.kindleClippingsTool.getLastManualImport(
      globalLogic.state.user!.id,
    );
  const logic = new DashboardKindleClippingsImportOverlayLogic({
    initialInputs: {
      sourceText: "clippings",
      manualImportStartedAt: storedImport.manualImportStartedAt,
      previousManualImport,
      uiContext,
      onClose: () => {},
      tool: await uiCapabilities.kindleClippingsTool.load(),
      landingState: {
        parsed,
        canExport: true,
        books: [],
      },
    } as never,
  });
  onTestFinished(() => logic.cleanup());
  return logic.handleImport();
}

async function importAfterSignIn(
  { storedImport, uiContext, uiCapabilities, bgModules }: App,
  parsed = storedImport.parsed,
) {
  await bgModules.kindleClippingsTool.saveLastImportState({
    ...storedImport,
    parsed,
  });
  window.history.replaceState(null, "", "/dashboard?kindleImport=auth");
  const logic = new DashboardBootLogic({
    initialInputs: {
      props: uiContext,
      // Without a user here, the dashboard preloads no other code.
      userId: undefined,
      kindleImport: uiCapabilities.kindleImport,
      benchmark: null,
      initialColumns: [],
      isSearchActive: true,
      accountMenuVariant: null,
    } as never,
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  await vi.waitFor(() =>
    expect(logic.state.kindleAuthIntentImportState).toMatch(/success|error/),
  );
}

const imports: [string, typeof importFromOverlay][] = [
  ["from the overlay", importFromOverlay],
  ["after the sign-in", importAfterSignIn],
];

it.each(imports)(
  "keeps the highlights of a Kindle import %s out of the next account",
  async (_name, start) => {
    const app = await setup();
    const { first, second, globalLogic } = app;
    const answer = app.holdAnswer(SAVE);
    const importing = start(app);
    await answer.reached;
    await app.switchTo(second);
    globalLogic.acceptAuthenticatedUser(app.secondUser);
    const cached = globalLogic.state.contentEntities;
    answer.release();

    await importing;
    expect(await app.savedTypes(second.user.id)).toEqual([]);
    expect(await app.savedTypes(first.user.id)).toEqual(["book"]);
    expect(app.messages).toEqual([
      {
        type: "showError",
        errorCategory: "red",
        message: "Your account changed.",
      },
    ]);
    expect(globalLogic.state.contentEntities).toEqual(cached);
    expect(app.captured()).toHaveLength(1);
    // The import did not finish, so it stays pending in the browser.
    expect(await app.storedRows()).toMatchObject([
      { id: "last-import", savedAt: STORED_IMPORT.savedAt },
    ]);
  },
  30_000,
);

it.each(imports)(
  "saves the books and then the highlights %s",
  async (_name, start) => {
    const app = await setup();
    await start(app);

    expect(await app.storedRows()).toContainEqual({
      id: `last-manual-import-started-at:${app.first.user.id}`,
      startedAt: STORED_IMPORT.manualImportStartedAt,
      skippedBookKeys: [],
    });
    expect(await app.savedTypes(app.first.user.id)).toEqual([
      "annotation",
      "book",
      "selector",
    ]);
    expect(app.calls.filter((name) => name === SAVE)).toHaveLength(2);
    expect(app.captured()).toEqual([]);
  },
  30_000,
);

it.each(imports)(
  "keeps an edited note when its highlight is imported again %s",
  async (_name, start) => {
    const app = await setup();
    await importFromOverlay(app);
    await app.sql.query(
      `update public.content_entities c
          set metadata = jsonb_set(c.metadata, '{content}', $2::jsonb)
         from public.user_content_entities u
        where u.content_id = c.id and u.user_id = $1 and c.type = 'annotation'`,
      [
        app.first.user.id,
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
    );
    // The clippings of this file have no dates, so the import time keeps them.
    await start(app);

    const { rows } = await app.sql.query<{ content: string }>(
      `select c.metadata->>'content' as content
         from public.user_content_entities u
         join public.content_entities c on c.id = u.content_id
        where u.user_id = $1 and c.type = 'annotation'`,
      [app.first.user.id],
    );
    expect(rows).toEqual([
      { content: expect.stringContaining("Edited in Memex") },
    ]);
    expect(app.captured()).toEqual([]);
  },
  30_000,
);

it.each(imports)(
  "imports a skipped book whole once it has an ISBN and keeps a deleted note away %s",
  async (_name, start) => {
    const startedAt = Date.parse("2026-01-01T00:00:00.000Z");
    const loaded = await setup();
    const app = {
      ...loaded,
      storedImport: {
        ...loaded.storedImport,
        manualImportStartedAt: startedAt,
      },
    };
    const [walden, tomSawyer] = REAL_CLIPPINGS.books;
    const savedBook = { ...walden, isbn_13: [newIsbn()] };
    // The tests share a database, so each run has its own clipping IDs.
    const highlights = REAL_CLIPPINGS.highlights.map((highlight) => ({
      ...highlight,
      id: crypto.randomUUID(),
      // The parser does not read the date format of a Kindle in the United States.
      addedOn: new Date(
        highlight.rawMetadata.split("Added on ")[1],
      ).toISOString(),
    }));
    const highlightsOf = ({ clientBookKey }: typeof walden) =>
      highlights.filter(({ bookKey }) => bookKey === clientBookKey);
    const quotesOf = (book: typeof walden) =>
      highlightsOf(book)
        .map(({ content }) => content)
        .sort();
    const file = {
      ...REAL_CLIPPINGS,
      books: [savedBook, tomSawyer],
      highlights,
    };
    const readQuotes = async () => {
      const { rows } = await app.sql.query<{ quote: string }>(
        `select s.metadata->>'quote' as quote
           from public.user_content_entities u
           join public.content_entities c on c.id = u.content_id
           join public.content_entities s
             on c.metadata->>'content' like '%' || s.id || '%'
          where u.user_id = $1 and c.type = 'annotation'
            and s.type = 'selector'`,
        [app.first.user.id],
      );
      return rows.map(({ quote }) => quote).sort();
    };
    const readLastImport = () =>
      app.bgModules.kindleClippingsTool.getLastManualImport(app.first.user.id);

    await importFromOverlay(app, file);
    expect(await readQuotes()).toEqual(quotesOf(walden));
    expect(await readLastImport()).toEqual({
      startedAt,
      skippedBookKeys: [tomSawyer.clientBookKey],
    });

    await app.sql.query(
      `delete from public.user_content_entities u
        using public.content_entities c
        where c.id = u.content_id and u.user_id = $1
          and c.type in ('annotation', 'selector')`,
      [app.first.user.id],
    );
    // A file without the skipped book does not forget it.
    await importFromOverlay(app, {
      ...file,
      books: [savedBook],
      highlights: highlightsOf(walden),
    });
    expect(await readLastImport()).toMatchObject({
      skippedBookKeys: [tomSawyer.clientBookKey],
    });

    await start(app, {
      ...file,
      books: [savedBook, { ...tomSawyer, isbn_13: [newIsbn()] }],
    });
    expect(await readQuotes()).toEqual(quotesOf(tomSawyer));
    expect(await readLastImport()).toEqual({ startedAt, skippedBookKeys: [] });
  },
  60_000,
);

it("imports another highlight at the position of an earlier one", async () => {
  const app = await setup();
  const { parsed } = structuredClone(app.storedImport);
  await importFromOverlay(app, parsed);
  parsed.highlights[0].content = REAL_CLIPPINGS.highlights[0].content;
  await importFromOverlay(app, parsed);

  expect(app.calls.filter((name) => name === SAVE)).toHaveLength(4);
}, 30_000);

it("sends the highlights that only another account has", async () => {
  const app = await setup();
  await importFromOverlay(app);
  await app.switchTo(app.second);
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
  await importFromOverlay(app);

  // The first account sent two requests.
  expect(app.calls.filter((name) => name === SAVE).length).toBeGreaterThan(2);
}, 30_000);

it("keeps the import time for its account", async () => {
  const app = await setup();
  await importFromOverlay(app);
  const { kindleClippingsTool } = app.bgModules;
  const read = (userId: string) =>
    kindleClippingsTool.getLastManualImport(userId);

  expect(await read(app.first.user.id)).toMatchObject({
    startedAt: STORED_IMPORT.manualImportStartedAt,
  });
  expect(await read(app.second.user.id)).toBeNull();
}, 30_000);

/**
 * Real titles, the longest first: the recorded Open Library answer to
 * `search.json?q=Have Space Suit Will Travel`. Its rules and source are in
 * server/src/features/books/services/testing/TESTING_STRATEGY.md.
 */
const SKIPPED_TITLES = (
  JSON.parse(
    readFileSync(
      "../server/src/features/books/services/testing/fixtures/openlibrary-query-have-space-suit-will-travel.json",
      "utf8",
    ),
  ) as { docs: { title: string }[] }
).docs
  .map(({ title }) => title)
  .toSorted((a, b) => b.length - a.length);

it("counts all books that an import skipped and names the first ones", async () => {
  const app = await setup();
  const shown = await openErrorBox(app.globalLogic.events);
  const { parsed } = app.storedImport;

  await importFromOverlay(app, {
    ...parsed,
    books: SKIPPED_TITLES.map((title) => ({ clientBookKey: title, title })),
    highlights: SKIPPED_TITLES.map((title) => ({
      ...parsed.highlights[0]!,
      id: title,
      bookKey: title,
      title,
    })),
  });

  // The error box cuts a longer message, so this is all that a person reads.
  expect(shown()).toEqual([
    "8 Kindle books were skipped because no ISBN was found: Have Space Suit Will Travel & Waldo and…, The Magazine of Fantasy and Science Fic…, Have Space Suit _ Will Travel Digital G… and 5 more. Contact support for help.",
  ]);
}, 30_000);
