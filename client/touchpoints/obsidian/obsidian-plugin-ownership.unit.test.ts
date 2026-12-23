// @vitest-environment happy-dom
import { Effect, Exit, Fiber, Scope } from "effect";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/ui-theme/utils/shadow-root-styles", () => ({
  attachUiStylesToShadowRoot: () => undefined,
}));
import type { TAbstractFile, TFile, WorkspaceLeaf } from "obsidian";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { ObsidianSidebarBridgeService } from "@/features/obsidian/services/obsidian-sidebar-bridge-service";
import type { ObsidianTimerServiceInterface } from "@/features/obsidian/services/obsidian-timer-service";
import { ObsidianPullImportLogic } from "./obsidian-pull-import-logic";
import {
  DEFAULT_PULL_IMPORT_SETTINGS,
  type PullImportSettings,
} from "./pull-import-definitions";
import { ObsidianResourceScope } from "./obsidian-resource-scope";
import { ResultCardRenderChild } from "./result-card-render-child";
import { ObsidianRuntime } from "./runtime";
import { ObsidianSidebarSessionCache } from "./sidebar-session-cache";
import type { ObsidianPullImportStorageInterface } from "./storage/obsidian-pull-import-storage";
import type { ObsidianVaultStorageInterface } from "./storage/obsidian-vault-storage";
import { MemexSidebarView } from "./view";

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function createFakeContext(onDispose?: () => void) {
  const listeners = new Set<() => void>();
  let initialized = 0;
  let cleanedUp = 0;
  let disposed = 0;

  const globalLogic = {
    state: {
      colorTheme: "dark" as "light" | "dark",
      hasAuthSession: false,
      user: null,
      contentEntities: {},
      referencesByContentEntityId: {},
    },
    plugins: {
      tags: {
        cacheTagEntities: () => undefined,
      },
    },
    initialize: async () => {
      initialized += 1;
    },
    cleanup: async () => {
      cleanedUp += 1;
    },
    applyHostColorTheme: (theme: "light" | "dark") => {
      globalLogic.state = { ...globalLogic.state, colorTheme: theme };
      for (const listener of listeners) {
        listener();
      }
    },
    addContentEntitiesToCache: () => undefined,
    replaceContentEntityCache: () => undefined,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  const context = {
    globalLogic,
    bgModules: {
      auth: {
        refreshIdToken: async () => null,
        completeOAuthFromCallbackUrl: async () => undefined,
        confirmAuth: async () => undefined,
      },
    },
    services: {
      logger: {
        debug: () => undefined,
        info: () => undefined,
        warn: () => undefined,
        error: () => undefined,
      },
      icons: {},
      runtimeConfig: {
        isEmulator: false,
        publicOrigin: "https://memex.garden",
        apiBaseUrl: "https://memex.garden/api/v1",
        storageBaseUrl: "https://memex.garden/api/v1/storage",
        publicImageFunctionBaseUrl: "https://memex.garden/api/v1/functions",
        mediaBaseUrl: "https://memex.garden/media",
      },
    },
    events: {},
    uiCapabilities: {},
  };

  return {
    context,
    disposeContext: () => {
      disposed += 1;
      onDispose?.();
    },
    counts: () => ({
      initialized,
      cleanedUp,
      disposed,
      listenerCount: listeners.size,
    }),
  };
}

function createRuntime(options: {
  setupContext: () => Promise<ReturnType<typeof createFakeContext>["context"]>;
  disposeContext?: (context: OptionsContextType) => void;
}) {
  return new ObsidianRuntime({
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
    initialTheme: "dark",
    setupContext: vi.fn().mockImplementation(options.setupContext),
    disposeContext: options.disposeContext,
  });
}

function createConnectedContainer(bounds: {
  left: number;
  top: number;
  width: number;
  height: number;
}): HTMLDivElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  el.getBoundingClientRect = () =>
    ({
      ...bounds,
      right: bounds.left + bounds.width,
      bottom: bounds.top + bounds.height,
      x: bounds.left,
      y: bounds.top,
      toJSON: () => bounds,
    }) as DOMRect;
  return el;
}

describe("Obsidian pane close vs plugin unload and resource ownership", () => {
  it("cancels a closing sidebar pane without aborting shared runtime init or clobbering another open pane", async () => {
    const contextGate =
      createDeferred<ReturnType<typeof createFakeContext>["context"]>();
    const fake = createFakeContext();
    const runtime = createRuntime({
      setupContext: () => contextGate.promise,
      disposeContext: fake.disposeContext,
    });
    const cache = new ObsidianSidebarSessionCache({
      renderSurface: () => null,
    });

    const pluginScope = Scope.makeUnsafe();
    const paneA = new MemexSidebarView(
      {} as WorkspaceLeaf,
      runtime,
      new ObsidianSidebarSessionCache({ renderSurface: () => null }),
      pluginScope,
    );
    paneA.contentEl = createConnectedContainer({
      left: 10,
      top: 20,
      width: 320,
      height: 600,
    });

    const paneB = new MemexSidebarView(
      {} as WorkspaceLeaf,
      runtime,
      cache,
      pluginScope,
    );
    paneB.contentEl = createConnectedContainer({
      left: 400,
      top: 30,
      width: 360,
      height: 640,
    });

    // Both panes start opening while shared runtime initialization is in flight.
    const openA = paneA.onOpen();
    const openB = paneB.onOpen();

    // Closing Pane A cancels only Pane A's wait; shared runtime still resolves for Pane B.
    await paneA.onClose();
    await openA;
    expect(fake.counts().disposed).toBe(0);

    contextGate.resolve(fake.context);
    await openB;

    const overlay = document.querySelector(
      '[data-memex-obsidian-sidebar-overlay="true"]',
    ) as HTMLDivElement | null;
    expect(overlay).not.toBeNull();
    expect(overlay?.style.visibility).toBe("visible");
    expect(overlay?.style.left).toBe("400px");

    await paneA.onOpen();
    const overlays = document.querySelectorAll<HTMLDivElement>(
      '[data-memex-obsidian-sidebar-overlay="true"]',
    );
    expect(overlays).toHaveLength(2);
    expect(overlays[1].style.left).toBe("10px");
    await paneA.onClose();
    expect(overlay?.style.visibility).toBe("visible");
    expect(overlay?.style.left).toBe("400px");

    expect(overlays[1].isConnected).toBe(false);
    await Effect.runPromise(Scope.close(pluginScope, Exit.void));
    expect(overlay?.isConnected).toBe(false);
    expect(fake.counts().disposed).toBe(0);
    expect(fake.counts().cleanedUp).toBe(0);

    // Plugin unload disposes both the session cache and the shared runtime.
    cache.dispose();
    await runtime.dispose();
    expect(
      document.querySelector('[data-memex-obsidian-sidebar-overlay="true"]'),
    ).toBeNull();
    expect(fake.counts().disposed).toBe(1);
    expect(fake.counts().cleanedUp).toBe(1);
    expect(fake.counts().listenerCount).toBe(0);

    paneA.contentEl.remove();
    paneB.contentEl.remove();
  });

  it("removes an open pane at once when the plugin scope closes during an accepted write", async () => {
    const fake = createFakeContext();
    const runtime = createRuntime({
      setupContext: async () => fake.context,
      disposeContext: fake.disposeContext,
    });
    const pluginScope = new ObsidianResourceScope();
    const scope = pluginScope.open();
    const pane = new MemexSidebarView(
      {} as WorkspaceLeaf,
      runtime,
      new ObsidianSidebarSessionCache({ renderSurface: () => null }),
      scope,
    );
    pane.contentEl = createConnectedContainer({
      left: 0,
      top: 0,
      width: 300,
      height: 500,
    });
    await pane.onOpen();

    const writeGate = createDeferred<void>();
    let writeFinished = false;
    pluginScope.fork(
      scope,
      Effect.uninterruptible(
        Effect.promise(async () => {
          await writeGate.promise;
          writeFinished = true;
        }),
      ),
    );

    const closed = pluginScope.close();
    expect(
      document.querySelector('[data-memex-obsidian-sidebar-overlay="true"]'),
    ).toBeNull();
    expect(writeFinished).toBe(false);

    writeGate.resolve();
    await closed;
    expect(writeFinished).toBe(true);
    await runtime.dispose();
    pane.contentEl.remove();
  });

  it("releases window listeners on sidebar cache park and disposes late-resolving runtime context on plugin unload", async () => {
    const contextGate =
      createDeferred<ReturnType<typeof createFakeContext>["context"]>();
    const fake = createFakeContext();
    const runtime = createRuntime({
      setupContext: () => contextGate.promise,
      disposeContext: fake.disposeContext,
    });

    const pendingContext = runtime.ensureContext().catch(() => "interrupted");
    await runtime.dispose();

    // Late resolution after dispose must immediately release the context.
    contextGate.resolve(fake.context);
    await pendingContext;
    await vi.waitFor(() => {
      expect(fake.counts().disposed).toBe(1);
      expect(fake.counts().cleanedUp).toBe(1);
    });

    // Verify sidebar cache releases window resize and scroll listeners on park.
    const viewport: EventTarget = window;
    const addSpy = vi.spyOn(viewport, "addEventListener");
    const removeSpy = vi.spyOn(viewport, "removeEventListener");
    const cache = new ObsidianSidebarSessionCache({
      renderSurface: () => null,
    });
    const container = createConnectedContainer({
      left: 0,
      top: 0,
      width: 240,
      height: 500,
    });

    cache.attach(container);
    cache.park();

    const addedResize = addSpy.mock.calls.filter(
      ([eventName]) => eventName === "resize",
    ).length;
    const removedResize = removeSpy.mock.calls.filter(
      ([eventName]) => eventName === "resize",
    ).length;
    const addedScroll = addSpy.mock.calls.filter(
      ([eventName]) => eventName === "scroll",
    ).length;
    const removedScroll = removeSpy.mock.calls.filter(
      ([eventName]) => eventName === "scroll",
    ).length;

    expect(addedResize).toBe(1);
    expect(removedResize).toBe(1);
    expect(addedScroll).toBe(1);
    expect(removedScroll).toBe(1);

    cache.dispose();
    container.remove();
    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

  it("isolates embedded result card file views, suppresses stale refreshes, and releases click listeners on reload and unload", async () => {
    const contextGate =
      createDeferred<ReturnType<typeof createFakeContext>["context"]>();
    const fake = createFakeContext();
    const runtime = createRuntime({
      setupContext: () => contextGate.promise,
      disposeContext: fake.disposeContext,
    });
    const host = {
      openExternalUrl: vi.fn(async () => undefined),
      openSearchNotesInSidebar: vi.fn(async () => undefined),
    };

    const containerA = document.createElement("div");
    const containerB = document.createElement("div");
    document.body.append(containerA, containerB);

    const addClickA = vi.spyOn(containerA, "addEventListener");
    const removeClickA = vi.spyOn(containerA, "removeEventListener");

    const childA = new ResultCardRenderChild(
      containerA,
      host,
      runtime,
      "invalid-payload-a",
    );
    const pluginScope = Scope.makeUnsafe();
    const childB = new ResultCardRenderChild(
      containerB,
      host,
      runtime,
      "invalid-payload-b",
      pluginScope,
    );

    // Start loading both views, then unload childA synchronously before context resolves.
    const loadA = childA.onload();
    const loadB = childB.onload();
    childA.onunload();

    contextGate.resolve(fake.context);
    await Promise.all([loadA, loadB]);

    // Stale mount of childA was suppressed; childB mounted cleanly.
    expect(containerA.childElementCount).toBe(0);
    expect(
      containerB.querySelector(".memex-obsidian-result-card-shadow-host"),
    ).not.toBeNull();
    expect(fake.counts().disposed).toBe(0);
    await vi.waitFor(() => {
      expect(containerB.firstElementChild?.shadowRoot?.textContent).toContain(
        "Invalid Memex result card payload.",
      );
    });

    // Reloading childA twice must release the previous click listener and mount once.
    await childA.onload();
    await childA.onload();
    expect(
      addClickA.mock.calls.filter(([name]) => name === "click").length,
    ).toBe(2);
    expect(
      removeClickA.mock.calls.filter(([name]) => name === "click").length,
    ).toBe(1);

    // Unloading childA releases the final listener and shadow host while childB stays mounted.
    childA.onunload();
    expect(
      removeClickA.mock.calls.filter(([name]) => name === "click").length,
    ).toBe(2);
    expect(containerA.childElementCount).toBe(0);
    expect(
      containerB.querySelector(".memex-obsidian-result-card-shadow-host"),
    ).not.toBeNull();

    await Effect.runPromise(Scope.close(pluginScope, Exit.void));
    expect(containerB.childElementCount).toBe(0);
    childB.onunload();
    containerA.remove();
    containerB.remove();
    await runtime.dispose();
    containerA.remove();
    containerB.remove();
  });

  it("lets accepted vault writes finish across pane close and outer interruption (Rule W)", async () => {
    const fake = createFakeContext();
    const runtime = createRuntime({
      setupContext: async () => fake.context,
      disposeContext: fake.disposeContext,
    });
    const cache = new ObsidianSidebarSessionCache({
      renderSurface: () => null,
    });
    const sidebarPane = new MemexSidebarView(
      {} as WorkspaceLeaf,
      runtime,
      cache,
    );
    sidebarPane.contentEl = createConnectedContainer({
      left: 0,
      top: 0,
      width: 300,
      height: 500,
    });
    await sidebarPane.onOpen();

    const files = new Map<string, string>();
    const folders = new Set<string>();
    const writeGate = createDeferred<void>();
    const writeStarted = createDeferred<void>();

    const vaultStorage: ObsidianVaultStorageInterface = {
      getFolderPaths: () => Array.from(folders),
      ensureFolder: async (folderPath) => {
        folders.add(folderPath);
      },
      getFile: (path) =>
        files.has(path) ? ({ path, name: path } as TAbstractFile) : null,
      isMarkdownFile: (file): file is TFile => file.path.endsWith(".md"),
      createFile: async (path, contents) => {
        if (path.startsWith("Inbox/")) {
          writeStarted.resolve();
          await writeGate.promise;
        }
        files.set(path, contents);
        return { path, name: path } as TFile;
      },
      readFile: async (file) => files.get(file.path) ?? "",
      processFile: async (file, transform) => {
        files.set(file.path, transform(files.get(file.path) ?? ""));
      },
      findMarkdownFile: async () => null,
    };

    const pullImportStorage: ObsidianPullImportStorageInterface = {
      pollImports: async () => ({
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
        next_updated_at: "2026-12-23T10:00:00.000Z",
        blocked_at: null,
        has_more: false,
      }),
      loadTagNames: async () => [],
    };

    const timerService: ObsidianTimerServiceInterface = {
      scheduleRepeating: () => 1,
      cancel: () => undefined,
    };

    let settings: PullImportSettings = {
      ...DEFAULT_PULL_IMPORT_SETTINGS,
      enabled: true,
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
    };

    const pullImportLogic = new ObsidianPullImportLogic({
      storage: pullImportStorage,
      vaultStorage,
      timerService,
      getSettings: () => settings,
      updateSettings: async (next) => {
        settings = next;
      },
    });

    const importFiber = Effect.runFork(pullImportLogic.runOnceEffect());
    await writeStarted.promise;

    // Close the sidebar pane while the vault file write is in flight.
    await sidebarPane.onClose();

    // Even if the outer fiber receives an interrupt signal during the accepted vault write,
    // Rule W ensures the accepted write finishes writing the note to the vault.
    const interruptPromise = Effect.runPromise(Fiber.interrupt(importFiber));
    writeGate.resolve();
    await interruptPromise;

    const importedPaths = Array.from(files.keys()).filter((path) =>
      path.startsWith("Inbox/"),
    );
    expect(importedPaths).toHaveLength(1);
    expect(files.get(importedPaths[0])).toContain("As We May Think");
    expect(files.get(importedPaths[0])).toContain(
      "memex-content-id: page-1945",
    );

    // Vault rename settings write also completes after pane close.
    const renamed = await pullImportLogic.handleVaultRename(
      { path: "Archive/Inbox" },
      "Inbox",
    );
    expect(renamed).toBe(true);
    expect(settings.rules[0].targetFolderPath).toBe("Archive/Inbox");

    cache.dispose();
    await runtime.dispose();
    sidebarPane.contentEl.remove();
  });
});
