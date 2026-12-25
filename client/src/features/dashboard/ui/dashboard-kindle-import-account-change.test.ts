import { expect, it, onTestFinished, vi } from "vitest";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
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
      manualImportStartedAt: STORED_IMPORT.manualImportStartedAt,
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
    const app = await setup();
    const { parsed } = structuredClone(app.storedImport);
    const [book] = parsed.books;
    const highlight = {
      ...parsed.highlights[0],
      // Before the time of the first import.
      addedOn: new Date(1_000).toISOString(),
    };
    const lateHighlight = {
      ...highlight,
      id: crypto.randomUUID(),
      bookKey: "late",
      content: "A highlight of the skipped book",
    };
    const file = {
      ...parsed,
      books: [book, { ...book, clientBookKey: "late", isbn_13: [] }],
      highlights: [highlight, lateHighlight],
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
      return rows.map(({ quote }) => quote);
    };
    const readLastImport = () =>
      app.bgModules.kindleClippingsTool.getLastManualImport(app.first.user.id);
    const startedAt = STORED_IMPORT.manualImportStartedAt;

    await importFromOverlay(app, file);
    expect(await readQuotes()).toEqual([highlight.content]);
    expect(await readLastImport()).toEqual({
      startedAt,
      skippedBookKeys: ["late"],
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
      books: [book],
      highlights: [highlight],
    });
    expect(await readLastImport()).toMatchObject({ skippedBookKeys: ["late"] });

    await start(app, {
      ...file,
      books: [book, { ...file.books[1], isbn_13: [newIsbn()] }],
    });
    expect(await readQuotes()).toEqual([lateHighlight.content]);
    expect(await readLastImport()).toEqual({ startedAt, skippedBookKeys: [] });
  },
  60_000,
);

it("imports another highlight at the position of an earlier one", async () => {
  const app = await setup();
  const { parsed } = structuredClone(app.storedImport);
  await importFromOverlay(app, parsed);
  parsed.highlights[0].content = "A highlight of a new file";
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
