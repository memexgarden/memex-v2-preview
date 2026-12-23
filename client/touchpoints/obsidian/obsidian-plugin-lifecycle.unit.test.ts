// @vitest-environment happy-dom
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

afterEach(() => {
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
