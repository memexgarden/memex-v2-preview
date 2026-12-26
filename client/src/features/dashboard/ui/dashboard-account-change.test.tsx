import { expect, it, onTestFinished, vi } from "vitest";
import { PROVIDER_MODEL } from "@/features/ai-chat/ui/test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { WebChromeLocalStorage } from "@/features/local-storage/storage/web-chrome-local-storage";
import { DASHBOARD_STATE_CACHE_STORAGE_KEY } from "../utils/state-cache";
import {
  NEXT_SPACE,
  NOTE_TEXT,
  setupDashboard,
  SPACE_NAME,
} from "./test-fixtures/dashboard-page";

const DRAFT_TEXT = "Private draft of the first account";

it("shows the next account only its own spaces", async () => {
  const app = await setupDashboard();
  app.show();
  await app.waitForSpace(SPACE_NAME);

  await app.signInElsewhere();

  await app.waitForSpace(NEXT_SPACE);
}, 30_000);

it("closes the chat of the earlier account and its draft", async () => {
  const app = await setupDashboard();
  const { globalLogic } = app;
  app.show();
  await app.waitForSpace(SPACE_NAME);
  globalLogic.events.emitDetached({
    type: "dashboardRouteRequested",
    route: "agent-chat",
    threadId: app.threadId,
  });
  // The message list measures its rows, and this page has no layout. So the
  // composer and the loaded thread show that the chat is open.
  // The first chat of a page loads its code, which takes seconds on a busy CI.
  await expect.poll(app.cachedIds, { timeout: 15_000 }).toContain(app.threadId);
  await app.waitUntilShown(PROVIDER_MODEL.name);
  const composer = document.querySelector<
    HTMLElement & {
      editor: { commands: { insertContent(text: string): void } };
    }
  >(".ProseMirror");
  composer!.editor.commands.insertContent(DRAFT_TEXT);
  await app.waitUntilShown(DRAFT_TEXT);

  await app.signInElsewhere();

  await app.waitForSpace(NEXT_SPACE);
  expect(app.shown()).not.toContain(DRAFT_TEXT);
  expect(app.cachedIds()).not.toContain(app.threadId);
}, 30_000);

it("closes the notes of the earlier account", async () => {
  const app = await setupDashboard();
  app.show();
  await app.waitForSpace(SPACE_NAME);
  await app.openNotes();

  await app.signInElsewhere();

  await app.waitForSpace(NEXT_SPACE);
  expect(app.shown()).not.toContain(NOTE_TEXT);
  expect(app.cachedIds()).not.toContain(app.note);
  expect(app.globalLogic.state.referencesByContentEntityId).not.toHaveProperty(
    app.page,
  );
}, 30_000);

it("closes the search in a sidebar", async () => {
  const app = await setupDashboard();
  app.show({ context: "sidebar", initialRoute: "search" });
  await app.waitForSpace(SPACE_NAME);
  // From now on the search server answers, without results.
  app.cloud.setMockResponse("stream-search", {
    stream: [{ type: "complete" }],
  });
  const field = document.querySelector<HTMLInputElement>(
    "[aria-label='Search']:is(input, textarea)",
  )!;
  // React sees only a value that the setter of the element itself gives.
  const { set } = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(field),
    "value",
  )!;
  set!.call(field, DRAFT_TEXT);
  field.dispatchEvent(new window.Event("input", { bubbles: true }) as never);
  field.dispatchEvent(
    new window.KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
    }) as never,
  );
  await app.waitUntilShown(DRAFT_TEXT);

  await app.signInElsewhere();

  await expect.poll(app.shown).not.toContain(DRAFT_TEXT);
}, 30_000);

it("closes the notes in a sidebar", async () => {
  const app = await setupDashboard();
  app.show({ context: "sidebar", initialRoute: "search" });
  await app.waitForSpace(SPACE_NAME);
  await app.openNotes();

  await app.signInElsewhere();

  await app.waitForSpace(NEXT_SPACE);
  expect(app.shown()).not.toContain(NOTE_TEXT);
}, 30_000);

it("drops the content when the session ends", async () => {
  const app = await setupDashboard();
  app.show();
  await app.waitForSpace(SPACE_NAME);
  await app.openNotes();

  await app.signOut();

  expect(app.cachedIds()).toEqual([]);
  await expect.poll(app.shown).not.toContain(NOTE_TEXT);
}, 30_000);

it.each([{ host: "web app" }, { host: "extension" }])(
  "opens the stored search in the $host only for its account",
  async ({ host }) => {
    const app = await setupDashboard({ isExtension: host === "extension" });
    const { dashboard } = app.bgModules;
    if (host === "web app") {
      const storage = new WebChromeLocalStorage({ storage: localStorage });
      vi.spyOn(app.webExtAPIs.storage.local, "get").mockImplementation(((
        keys: string,
      ) => storage.get(keys)) as never);
      vi.spyOn(app.webExtAPIs.storage.local, "set").mockImplementation(((
        values: Record<string, unknown>,
      ) => storage.set(values)) as never);
    }
    await dashboard.persistStateCachePatch(
      { search: { query: DRAFT_TEXT, viewMode: "list" } },
      app.firstUser.id,
    );
    const close = app.show();
    await app.waitUntilShown(DRAFT_TEXT);
    close();

    await app.signInElsewhere();
    app.show();

    await app.waitForSpace(NEXT_SPACE);
    expect(app.shown()).not.toContain(DRAFT_TEXT);
    // The layout belongs to the device, so it stays.
    await dashboard.persistStateCachePatch(
      { search: { searchMode: "hybrid" } },
      app.secondUser.id,
    );
    expect(
      await dashboard.getPersistedValue(DASHBOARD_STATE_CACHE_STORAGE_KEY),
    ).toMatchObject({
      userId: app.secondUser.id,
      search: { query: "", viewMode: "list", searchMode: "hybrid" },
    });
  },
  30_000,
);

it("does not store a waiting search for the next account", async () => {
  const app = await setupDashboard();
  const { dashboard } = app.bgModules;
  const { local } = app.webExtAPIs.storage;
  const set = local.set.bind(local);
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  onTestFinished(() => release.resolve());
  vi.spyOn(local, "set").mockImplementationOnce((async (
    values: Record<string, unknown>,
  ) => {
    reached.resolve();
    await release.promise;
    await set(values);
  }) as never);
  const save = (query: string) =>
    dashboard.persistStateCachePatch(
      { search: { query } },
      app.globalLogic.state.user?.id,
    );
  const waiting = [save("earlier"), save(DRAFT_TEXT)];
  await reached.promise;

  await app.signInElsewhere();
  release.resolve();
  await Promise.all(waiting);
  // A page that has not heard of the change still names the first account.
  await dashboard.persistStateCachePatch(
    { search: { query: DRAFT_TEXT } },
    app.firstUser.id,
  );
  await dashboard.persistStateCachePatch(
    { search: { searchMode: "hybrid" } },
    app.secondUser.id,
  );

  expect(
    await dashboard.getPersistedValue(DASHBOARD_STATE_CACHE_STORAGE_KEY),
  ).toMatchObject({
    userId: app.secondUser.id,
    search: { query: "", searchMode: "hybrid" },
  });
}, 30_000);
