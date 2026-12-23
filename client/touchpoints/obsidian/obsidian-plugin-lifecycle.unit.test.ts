// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "disableIframePageLoading": true } }
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EventRef, TFile, WorkspaceLeaf } from "obsidian";
import { ObsidianSidebarBridgeService } from "@/features/obsidian/services/obsidian-sidebar-bridge-service";
import type { ObsidianTimerServiceInterface } from "@/features/obsidian/services/obsidian-timer-service";

const { mocks } = vi.hoisted(() => ({
  mocks: {
    loadDataImpl: async (): Promise<unknown> => ({}),
    saveDataImpl: async (_data: unknown): Promise<void> => undefined,
    authSubscribe: vi.fn(),
    authUnsubscribe: vi.fn(),
    authGetSession: vi.fn(),
    authRestoreSession: vi.fn(),
    setupContext: vi.fn(),
    disposeContext: vi.fn(),
    timerSchedule: vi.fn(),
    timerCancel: vi.fn(),
    pollImports: vi.fn(),
    createFileImpl: async (_path: string, _contents: string) => undefined,
  },
}));

vi.mock("@/features/ui-theme/utils/shadow-root-styles", () => ({
  attachUiStylesToShadowRoot: () => undefined,
}));

vi.mock("@/features/core/live/setup/database-client", () => ({
  getMemexAuthClient: () => ({
    getSession: () => mocks.authGetSession(),
    restoreSession: (tokens: unknown) => mocks.authRestoreSession(tokens),
    subscribe: (listener: (session: unknown) => void) => {
      mocks.authSubscribe(listener);
      return () => mocks.authUnsubscribe();
    },
  }),
  getDatabaseClient: () => ({}),
}));

vi.mock("@/features/core/live/create-obsidian-dependencies", async () => {
  const { ObsidianRuntime } = await import("./runtime");
  const { ObsidianPullImportLogic } =
    await import("./obsidian-pull-import-logic");

  return {
    createObsidianRuntime: (options: {
      resolveRuntimeUrl?: (path: string) => string | null;
      initialTheme?: "light" | "dark";
    }) =>
      new ObsidianRuntime({
        ...options,
        externalUrls: {
          openWithAnchor: () => true,
          openInHost: async () => true,
        },
        pendingSignIn: {
          start: () => "sign-in-id",
          take: () => true,
        },
        sidebarBaseUrl: "https://memex.garden",
        sidebarBridge: new ObsidianSidebarBridgeService({ window }),
        setupContext: () => mocks.setupContext(),
        disposeContext: (ctx) => mocks.disposeContext(ctx),
      }),
    createObsidianPullImportLogic: (options: {
      getSettings: () => import("./pull-import-definitions").PullImportSettings;
      updateSettings: (
        settings: import("./pull-import-definitions").PullImportSettings,
      ) => Promise<void>;
    }) => {
      const files = new Map<string, string>();
      const timerService: ObsidianTimerServiceInterface = {
        scheduleRepeating: (callback, intervalMs) =>
          mocks.timerSchedule(callback, intervalMs),
        cancel: (id) => mocks.timerCancel(id),
      };
      return new ObsidianPullImportLogic({
        storage: {
          pollImports: (params) => mocks.pollImports(params),
          loadTagNames: async () => [],
        },
        vaultStorage: {
          getFolderPaths: () => [],
          ensureFolder: async () => undefined,
          getFile: (path) => (files.has(path) ? { path, name: path } : null),
          isMarkdownFile: (file): file is TFile => file.path.endsWith(".md"),
          createFile: async (path, contents) => {
            await mocks.createFileImpl(path, contents);
            files.set(path, contents);
            return { path, name: path };
          },
          readFile: async (file) => files.get(file.path) ?? "",
          processFile: async (file, transform) => {
            files.set(file.path, transform(files.get(file.path) ?? ""));
          },
          findMarkdownFile: async () => null,
        },
        timerService,
        getSettings: options.getSettings,
        updateSettings: options.updateSettings,
      });
    },
  };
});

import MemexObsidianPlugin from "./main";
import { connectPage, createFakeContext } from "./test-obsidian-context";
import type { MemexSidebarView } from "./view";

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function createMockApp() {
  const workspaceEvents = new Map<
    EventRef,
    { name: string; callback: (...args: never[]) => void }
  >();
  const vaultEvents = new Map<
    EventRef,
    { name: string; callback: (...args: never[]) => void }
  >();
  const layoutReadyCallbacks: Array<() => void> = [];
  const detachedLeaves: unknown[] = [];
  const leaves: WorkspaceLeaf[] = [];
  const secrets = new Map<string, string>();

  const workspace = {
    on: (name: string, callback: (...args: never[]) => void): EventRef => {
      const ref: EventRef = {};
      workspaceEvents.set(ref, { name, callback });
      return ref;
    },
    offref: (ref: EventRef) => {
      workspaceEvents.delete(ref);
    },
    onLayoutReady: (callback: () => void) => {
      layoutReadyCallbacks.push(callback);
    },
    getLeavesOfType: () => leaves,
    getRightLeaf: () => null,
    getLeaf: () => null,
    revealLeaf: async () => undefined,
  };

  const vault = {
    getAbstractFileByPath: vi.fn(),
    getAllLoadedFiles: vi.fn(),
    getMarkdownFiles: vi.fn(),
    create: vi.fn(),
    createFolder: vi.fn(),
    read: vi.fn(),
    process: vi.fn(),
    adapter: { getResourcePath: (path: string) => path },
    on: (name: string, callback: (...args: never[]) => void): EventRef => {
      const ref: EventRef = {};
      vaultEvents.set(ref, { name, callback });
      return ref;
    },
    offref: (ref: EventRef) => {
      vaultEvents.delete(ref);
    },
  };

  const secretStorage = {
    getSecret: (id: string) => secrets.get(id) ?? null,
    setSecret: (id: string, value: string) => {
      secrets.set(id, value);
    },
    listSecrets: () => Array.from(secrets.keys()),
  };

  const addLeaf = () => {
    const leaf = {
      view: {
        contentEl: document.createElement("div"),
        getViewType: () => "memex-sidebar",
      },
      setViewState: vi.fn(),
      detach: () => {
        detachedLeaves.push(leaf);
      },
    };
    leaves.push(leaf);
    return leaf;
  };

  return {
    app: { workspace, vault, secretStorage },
    workspaceEvents,
    vaultEvents,
    layoutReadyCallbacks,
    detachedLeaves,
    addLeaf,
  };
}

const startedPlugins: MemexObsidianPlugin[] = [];

afterEach(async () => {
  for (const plugin of startedPlugins.splice(0)) await plugin.onunload();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("MemexObsidianPlugin Effect resource ownership", () => {
  it("interrupts startup when onunload runs before loadData finishes", async () => {
    const loadGate = createDeferred<unknown>();
    mocks.loadDataImpl = () => loadGate.promise;
    mocks.authGetSession.mockResolvedValue(null);
    mocks.timerSchedule.mockReturnValue(77);

    const mockApp = createMockApp();
    const plugin = new MemexObsidianPlugin();
    plugin.app = mockApp.app;
    plugin.manifest = {
      id: "memex",
      dir: ".obsidian/plugins/memex",
      name: "Memex",
      version: "1.0.0",
    };
    plugin.loadData = () => mocks.loadDataImpl();
    plugin.saveData = (data: unknown) => mocks.saveDataImpl(data);

    const loadPromise = plugin.onload();
    await plugin.onunload();
    loadGate.resolve({
      pullImport: { enabled: true, pollIntervalMinutes: 5 },
    });
    await loadPromise;

    expect(mockApp.workspaceEvents.size).toBe(0);
    expect(mockApp.vaultEvents.size).toBe(0);
    expect(mocks.authSubscribe).not.toHaveBeenCalled();
    expect(mocks.timerSchedule).not.toHaveBeenCalled();
  });

  it("releases workspace listeners, vault listeners, auth sync, and polling on plugin unload", async () => {
    mocks.loadDataImpl = async () => ({
      pullImport: {
        enabled: true,
        pollIntervalMinutes: 5,
        lastFetchedUpdatedAt: "2026-12-22T00:00:00.000Z",
        rules: [
          {
            id: "rule-1",
            name: "Inbox",
            enabled: true,
            contentTypes: ["web"],
            targetFolderPath: "Inbox",
          },
        ],
      },
    });
    mocks.saveDataImpl = async () => undefined;
    mocks.authGetSession.mockResolvedValue(null);
    mocks.timerSchedule.mockReturnValue(42);
    mocks.pollImports.mockResolvedValue({
      items: [],
      next_updated_at: null,
      blocked_at: null,
      has_more: false,
    });

    const mockApp = createMockApp();
    mockApp.addLeaf();
    const plugin = new MemexObsidianPlugin();
    plugin.app = mockApp.app;
    plugin.manifest = {
      id: "memex",
      dir: ".obsidian/plugins/memex",
      name: "Memex",
      version: "1.0.0",
    };
    plugin.loadData = () => mocks.loadDataImpl();
    plugin.saveData = (data: unknown) => mocks.saveDataImpl(data);

    await plugin.onload();

    expect(mockApp.workspaceEvents.size).toBe(2);
    expect(mockApp.vaultEvents.size).toBe(1);
    expect(mocks.authSubscribe).toHaveBeenCalledTimes(1);
    expect(mocks.timerSchedule).toHaveBeenCalledTimes(1);

    await plugin.onunload();

    expect(mockApp.workspaceEvents.size).toBe(0);
    expect(mockApp.vaultEvents.size).toBe(0);
    expect(mocks.authUnsubscribe).toHaveBeenCalledTimes(1);
    expect(mocks.timerCancel).toHaveBeenCalledWith(42);
    expect(mockApp.detachedLeaves).toHaveLength(1);
  });

  it("releases display, polling, and auth sync while an accepted vault write is still running", async () => {
    mocks.loadDataImpl = async () => ({
      pullImport: {
        enabled: true,
        pollIntervalMinutes: 5,
        lastFetchedUpdatedAt: "2026-12-22T00:00:00.000Z",
        rules: [
          {
            id: "rule-1",
            name: "Inbox",
            enabled: true,
            contentTypes: ["web"],
            targetFolderPath: "Inbox",
          },
        ],
      },
    });
    mocks.authGetSession.mockResolvedValue({
      access_token: "test-access-token",
      refresh_token: "test-refresh-token",
    });
    mocks.timerSchedule.mockReturnValue(42);
    mocks.pollImports.mockResolvedValue({
      items: [
        {
          rule_id: "rule-1",
          rule_order: 0,
          content_id: "page-1945",
          library_id: "lib-1",
          content_type: "web",
          updated_at: "2026-12-23T10:00:00.000Z",
          metadata: {
            title: "As We May Think",
            url: "https://en.wikipedia.org/wiki/As_We_May_Think",
          },
        },
      ],
      next_updated_at: null,
      blocked_at: null,
      has_more: false,
    });
    const writeStarted = createDeferred<void>();
    const writeGate = createDeferred<void>();
    let writeFinished = false;
    mocks.createFileImpl = async (path) => {
      if (!path.startsWith("Inbox/")) return;
      writeStarted.resolve();
      await writeGate.promise;
      writeFinished = true;
    };

    const mockApp = createMockApp();
    mockApp.addLeaf();
    const plugin = new MemexObsidianPlugin();
    plugin.app = mockApp.app;
    plugin.manifest = {
      id: "memex",
      dir: ".obsidian/plugins/memex",
      name: "Memex",
      version: "1.0.0",
    };
    plugin.loadData = () => mocks.loadDataImpl();
    plugin.saveData = (data: unknown) => mocks.saveDataImpl(data);

    await plugin.onload();
    await writeStarted.promise;

    // Obsidian does not wait for onunload, so the release must happen in the call.
    const unloaded = plugin.onunload();
    expect(mocks.authUnsubscribe).toHaveBeenCalledTimes(1);
    expect(mocks.timerCancel).toHaveBeenCalledWith(42);
    expect(mockApp.workspaceEvents.size).toBe(0);
    expect(mockApp.vaultEvents.size).toBe(0);
    expect(mockApp.detachedLeaves).toHaveLength(1);
    expect(writeFinished).toBe(false);

    writeGate.resolve();
    await unloaded;
    expect(writeFinished).toBe(true);
    mocks.createFileImpl = async () => undefined;
  });
});

describe("Obsidian sidebar sessions", () => {
  async function startPlugin() {
    mocks.loadDataImpl = async () => ({});
    mocks.authGetSession.mockResolvedValue(null);
    const contextGate =
      createDeferred<ReturnType<typeof createFakeContext>["context"]>();
    const fake = createFakeContext();
    mocks.setupContext.mockImplementation(() => contextGate.promise);
    const plugin = new MemexObsidianPlugin();
    plugin.app = createMockApp().app;
    plugin.manifest = {
      id: "memex",
      dir: ".obsidian/plugins/memex",
      name: "Memex",
      version: "1.0.0",
    };
    plugin.loadData = () => mocks.loadDataImpl();
    let createView!: (leaf: WorkspaceLeaf) => MemexSidebarView;
    plugin.registerView = (_type, factory) => {
      createView = factory as typeof createView;
    };
    startedPlugins.push(plugin);
    await plugin.onload();
    return {
      plugin,
      fake,
      ready: () => contextGate.resolve(fake.context),
      createPane: () => {
        const pane = createView({} as WorkspaceLeaf);
        pane.contentEl = document.createElement("div");
        document.body.append(pane.contentEl);
        return pane;
      },
    };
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
    expect(listeners("message")).toBe(1);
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
    const { plugin, fake, ready, createPane } = await startPlugin();
    const { auth } = fake.context.bgModules;
    const readSession = async () => ({
      accessToken: `token-${fake.context.globalLogic.state.user?.id}`,
      refreshToken: "refresh",
      expiresAt: null,
      tokenType: "bearer",
      providerToken: null,
      providerRefreshToken: null,
    });
    auth.refreshIdToken = readSession;
    fake.setGlobalState({ hasAuthSession: true, user: { id: "account-a" } });
    ready();
    const pane = createPane();
    await pane.onOpen();
    await vi.waitFor(() => expect(pages()[0]).toBeTruthy());
    const received = connectPage(pages()[0]!);
    await vi.waitFor(() => expect(received).toEqual(["token-account-a"]));
    await pane.onClose();

    const failedRead = vi.fn(async () => {
      throw new Error("Auth session lookup timed out");
    });
    auth.refreshIdToken = failedRead;
    fake.setGlobalState({ colorTheme: "light" });
    fake.setGlobalState({ user: { id: "account-b" } });
    await vi.waitFor(() => expect(received).toEqual(["token-account-a", null]));

    await createPane().onOpen();
    expect(failedRead).toHaveBeenCalled();
    expect(received).toEqual(["token-account-a", null]);

    auth.refreshIdToken = readSession;
    fake.setGlobalState({ colorTheme: "dark" });
    await vi.waitFor(() =>
      expect(received).toEqual(["token-account-a", null, "token-account-b"]),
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
