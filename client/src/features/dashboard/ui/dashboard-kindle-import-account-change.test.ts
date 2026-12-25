import { expect, it, onTestFinished, vi } from "vitest";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import { DashboardBootLogic } from "./dashboard-boot-logic";
import { DashboardKindleClippingsImportOverlayLogic } from "./dashboard-kindle-clippings-import-overlay-logic";
import { STORED_IMPORT, setupKindleImportApp } from "./test-kindle-import-app";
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
  { storedImport, uiContext, uiCapabilities }: App,
  parsed = storedImport.parsed,
) {
  const logic = new DashboardKindleClippingsImportOverlayLogic({
    initialInputs: {
      sourceText: "clippings",
      manualImportStartedAt: STORED_IMPORT.manualImportStartedAt,
      previousManualImportStartedAt: null,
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

async function importAfterSignIn({ uiContext, uiCapabilities }: App) {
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

const imports: [string, (app: App) => Promise<void>][] = [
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
  "does not send a highlight again that Memex already has %s",
  async (_name, start) => {
    const app = await setup();
    await importFromOverlay(app);
    const saves = () => app.calls.filter((name) => name === SAVE).length;
    expect(saves()).toBe(2);
    // The clippings of this file have no dates, so the import time keeps them.
    await start(app);

    // A second save would replace a note that changed in Memex.
    expect(saves()).toBe(2);
    expect(app.captured()).toEqual([]);
  },
  30_000,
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
    kindleClippingsTool.getLastManualImportStartedAt(userId);

  expect(await read(app.first.user.id)).toBe(
    STORED_IMPORT.manualImportStartedAt,
  );
  expect(await read(app.second.user.id)).toBeNull();
}, 30_000);

it("stores no import time when a book was skipped", async () => {
  const app = await setup();
  const { parsed } = structuredClone(app.storedImport);
  parsed.books[0].isbn_13 = [];
  await importFromOverlay(app, parsed);

  expect(
    await app.bgModules.kindleClippingsTool.getLastManualImportStartedAt(
      app.first.user.id,
    ),
  ).toBeNull();
}, 30_000);
