import { describe, expect, it, vi } from "vitest";
import { DEFAULT_PULL_IMPORT_SETTINGS } from "./pull-import-definitions";
import {
  connectPage,
  createDeferred,
  setupObsidianTestApp,
  type ObsidianTestApp,
} from "./test-obsidian-app";
import {
  createTestPlugin,
  IMPORT_DATA,
  OLD_CURSOR,
  PAGE_UPDATED_AT,
  seedImportPages,
} from "./test-obsidian-plugin";

const { mocks } = vi.hoisted(() => ({
  mocks: {
    setupContext: vi.fn(),
    getDatabaseClient: vi.fn(),
    getSession: vi.fn(),
    unsubscribeAuth: vi.fn(),
    subscribeAuth: vi.fn(),
  },
}));

vi.mock("@/features/ui-theme/utils/shadow-root-styles", () => ({
  attachUiStylesToShadowRoot: () => undefined,
}));

vi.mock("../web/web-platform-setup", () => ({
  setupWebPlatformContext: () => mocks.setupContext(),
}));

vi.mock("@/features/core/live/setup/database-client", async (original) => ({
  ...(await original<
    typeof import("@/features/core/live/setup/database-client")
  >()),
  getDatabaseClient: () => mocks.getDatabaseClient(),
  getMemexAuthClient: () => ({
    getSession: () => mocks.getSession(),
    restoreSession: async () => undefined,
    subscribe: (listener: (session: unknown) => void) => {
      mocks.subscribeAuth(listener);
      return () => mocks.unsubscribeAuth();
    },
  }),
}));

async function setupPlugin(data?: unknown) {
  vi.clearAllMocks();
  const app = await setupObsidianTestApp();
  mocks.setupContext.mockImplementation(async () => app.context);
  mocks.getDatabaseClient.mockReturnValue(app.db);
  mocks.getSession.mockResolvedValue(app.first);
  return { app, ...createTestPlugin(data) };
}

describe("MemexObsidianPlugin Effect resource ownership", () => {
  async function setupManualImport() {
    const host = await setupPlugin({
      pullImport: { ...IMPORT_DATA.pullImport, enabled: false },
    });
    await seedImportPages(host.app);
    await host.plugin.onload();
    return host;
  }

  it("stops a manual import before its first note on unload", async () => {
    const { app, plugin, vault, savedImport } = await setupManualImport();
    const poll = app.holdNext("memex_poll_obsidian_imports");
    const command = plugin.runPullImportNow();
    await poll.reached;
    const read = vault.holdNext(
      "read",
      DEFAULT_PULL_IMPORT_SETTINGS.templatesFolderPath,
    );
    poll.release();
    await read.reached;
    const unloaded = plugin.onunload();
    read.release();
    await Promise.all([unloaded, command]);

    expect(vault.notes("Inbox")).toHaveLength(0);
    expect(savedImport().lastFetchedUpdatedAt).toBe(OLD_CURSOR);
  });

  it("waits for an accepted manual import and its cursor on unload", async () => {
    const { plugin, vault, savedImport } = await setupManualImport();
    const write = vault.holdNext("create", "Inbox");
    const command = plugin.runPullImportNow();
    await write.reached;
    const unloaded = plugin.onunload();
    write.release();
    await unloaded;

    expect(vault.notes("Inbox")).toHaveLength(2);
    expect(Date.parse(savedImport().lastFetchedUpdatedAt ?? "")).toBe(
      Date.parse(PAGE_UPDATED_AT),
    );
    await command;
  });

  it("interrupts startup when onunload runs before loadData finishes", async () => {
    const { plugin, vault, workspaceEvents } = await setupPlugin();
    const loadGate = createDeferred<unknown>();
    plugin.loadData = () => loadGate.promise;
    const setInterval = vi.spyOn(window, "setInterval");

    const loadPromise = plugin.onload();
    await plugin.onunload();
    loadGate.resolve(IMPORT_DATA);
    await loadPromise;

    expect(workspaceEvents.size).toBe(0);
    expect(vault.listenerCount()).toBe(0);
    expect(mocks.subscribeAuth).not.toHaveBeenCalled();
    expect(setInterval).not.toHaveBeenCalled();
  });

  it("releases listeners, auth sync, polling and panes on unload while an accepted vault write still runs", async () => {
    const { app, plugin, vault, workspaceEvents, detachedLeaves, addLeaf } =
      await setupPlugin(IMPORT_DATA);
    await seedImportPages(app);
    addLeaf();
    const setInterval = vi.spyOn(window, "setInterval");
    const clearInterval = vi.spyOn(window, "clearInterval");
    const write = vault.holdNext("create", "Inbox");
    await plugin.onload();
    await write.reached;
    expect(workspaceEvents.size).toBe(2);
    expect(vault.listenerCount()).toBe(1);
    expect(mocks.subscribeAuth).toHaveBeenCalledOnce();
    expect(setInterval).toHaveBeenCalledOnce();

    // Obsidian does not wait for onunload, so the release must happen in the call.
    const unloaded = plugin.onunload();
    expect(workspaceEvents.size).toBe(0);
    expect(vault.listenerCount()).toBe(0);
    expect(mocks.unsubscribeAuth).toHaveBeenCalledOnce();
    expect(clearInterval).toHaveBeenCalledWith(
      setInterval.mock.results[0].value,
    );
    expect(detachedLeaves).toHaveLength(1);
    expect(vault.notes("Inbox")).toHaveLength(0);

    write.release();
    await unloaded;
    expect(vault.notes("Inbox")).toHaveLength(2);
  });
});

describe("Obsidian sidebar sessions", () => {
  async function startPlugin() {
    const host = await setupPlugin();
    const contextGate = createDeferred<ObsidianTestApp["context"]>();
    mocks.setupContext.mockImplementation(() => contextGate.promise);
    await host.plugin.onload();
    return { ...host, ready: () => contextGate.resolve(host.app.context) };
  }

  const overlays = () =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        "[data-memex-obsidian-sidebar-overlay]",
      ),
    );
  const pages = () =>
    overlays().map((overlay) => overlay.shadowRoot?.querySelector("iframe"));

  it("keeps the page of a closed pane for the next open and removes it on unload", async () => {
    const { plugin, ready, createPane } = await startPlugin();
    ready();
    const listeners = trackWindowListeners();
    const first = createPane();
    await first.onOpen();
    await vi.waitFor(() => expect(pages()[0]).toBeTruthy());
    const [page] = pages();
    await vi.waitFor(() => expect(listeners("message")).toBe(1));
    expect([listeners("resize"), listeners("scroll")]).toEqual([1, 1]);

    await first.onClose();
    expect(pages()).toEqual([page]);
    expect(page?.isConnected).toBe(true);
    expect(overlays()[0].style.visibility).toBe("hidden");
    expect([listeners("resize"), listeners("scroll")]).toEqual([0, 0]);

    await createPane().onOpen();
    expect(pages()).toEqual([page]);
    expect([listeners("resize"), listeners("scroll")]).toEqual([1, 1]);

    await plugin.onunload();
    expect(overlays()).toHaveLength(0);
    expect(listeners("message")).toBe(0);
  });

  it("removes a parked page on unload", async () => {
    const { plugin, ready, createPane } = await startPlugin();
    ready();
    const pane = createPane();
    await pane.onOpen();
    await pane.onClose();
    expect(overlays()).toHaveLength(1);
    await plugin.onunload();
    expect(overlays()).toHaveLength(0);
  });

  it("keeps each page of two panes and gives the last closed one to the next open", async () => {
    const { plugin, ready, createPane } = await startPlugin();
    ready();
    const [first, second] = [createPane(), createPane()];
    await first.onOpen();
    await second.onOpen();
    await vi.waitFor(() => expect(pages().every(Boolean)).toBe(true));
    const [firstPage, secondPage] = pages();
    expect(firstPage).not.toBe(secondPage);

    // A page can still hold a message that waits for its references.
    await second.onClose();
    expect(secondPage?.isConnected).toBe(true);
    expect(overlays().map(({ style }) => style.visibility)[1]).toBe("hidden");

    await first.onClose();
    const visible = createPane();
    await visible.onOpen();
    visible.contentEl.getBoundingClientRect = () => new DOMRect(0, 0, 300, 500);
    window.dispatchEvent(new Event("resize"));
    expect(overlays().map(({ style }) => style.visibility)).toEqual([
      "visible",
      "hidden",
    ]);
    expect(pages()).toEqual([firstPage, secondPage]);
    await plugin.onunload();
    expect(overlays()).toHaveLength(0);
  });

  it("signs a parked page out when another account signs in and its session read fails", async () => {
    const { app, plugin, ready, createPane } = await startPlugin();
    const [first, second] = [app.first.access_token, app.second.access_token];
    ready();
    const pane = createPane();
    await pane.onOpen();
    await vi.waitFor(() => expect(pages()[0]).toBeTruthy());
    const page = connectPage(pages()[0]!);
    page.sendReady();
    await vi.waitFor(() => expect(page.tokens()).toEqual([first]));
    await pane.onClose();

    const readSession = app.readSession.getMockImplementation()!;
    app.readSession.mockRejectedValue(new Error("Session lookup timed out"));
    await app.switchAccount();
    await vi.waitFor(() => expect(page.tokens()).toEqual([first, null]));

    await createPane().onOpen();
    expect(page.tokens()).toEqual([first, null]);

    app.readSession.mockImplementation(readSession);
    app.globalLogic.applyHostColorTheme("light");
    await vi.waitFor(() =>
      expect(page.tokens()).toEqual([first, null, second]),
    );
    await plugin.onunload();
  });

  it("does not share or lose a page when open and close overlap", async () => {
    const { plugin, ready, createPane } = await startPlugin();
    const cancelled = createPane();
    const cancelledOpen = cancelled.onOpen();
    await cancelled.onClose();
    await cancelledOpen;
    expect(overlays()).toHaveLength(0);

    ready();
    const pane = createPane();
    await pane.onOpen();
    await vi.waitFor(() => expect(pages()[0]).toBeTruthy());
    const [page] = pages();
    const closing = pane.onClose();
    const next = createPane();
    const opening = next.onOpen();
    await Promise.all([closing, opening]);
    expect(pages()).toEqual([page]);

    const other = createPane();
    await other.onOpen();
    expect(overlays()).toHaveLength(2);
    await plugin.onunload();
    expect(overlays()).toHaveLength(0);
  });
});

/** Counts the window listeners that were added after this call and still exist. */
function trackWindowListeners(): (type: string) => number {
  const live = new Map<string, Set<unknown>>();
  const viewport: EventTarget = window;
  const add = viewport.addEventListener.bind(viewport);
  const remove = viewport.removeEventListener.bind(viewport);
  vi.spyOn(viewport, "addEventListener").mockImplementation(
    (type, listener, options) => {
      live.set(type, (live.get(type) ?? new Set()).add(listener));
      add(type, listener, options);
    },
  );
  vi.spyOn(viewport, "removeEventListener").mockImplementation(
    (type, listener, options) => {
      live.get(type)?.delete(listener);
      remove(type, listener, options);
    },
  );
  return (type) => live.get(type)?.size ?? 0;
}
