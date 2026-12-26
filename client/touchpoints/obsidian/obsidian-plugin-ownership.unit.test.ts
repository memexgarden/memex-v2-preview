import { Effect, Exit, Scope } from "effect";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/ui-theme/utils/shadow-root-styles", () => ({
  attachUiStylesToShadowRoot: () => undefined,
}));
import type { WorkspaceLeaf } from "obsidian";
import { ObsidianResourceScope } from "./obsidian-resource-scope";
import { ResultCardRenderChild } from "./result-card-render-child";
import { ObsidianSidebarSessionCache } from "./sidebar-session-cache";
import { ObsidianSidebarSessionPool } from "./sidebar-session-pool";
import {
  createDeferred,
  createTestRuntime,
  setupObsidianTestApp,
  type ObsidianTestApp,
} from "./test-obsidian-app";
import { MemexSidebarView } from "./view";

/** A runtime whose context waits until `ready`. */
async function setupRuntime() {
  const app = await setupObsidianTestApp();
  const contextGate = createDeferred<ObsidianTestApp["context"]>();
  const cleanup = vi.spyOn(app.globalLogic, "cleanup");
  return {
    ...createTestRuntime(() => contextGate.promise),
    cleanup,
    ready: () => contextGate.resolve(app.context),
  };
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

/** Sidebar pages without content, removed when the plugin scope closes. */
function createSessions(pluginScope?: Scope.Scope) {
  const sessions = new ObsidianSidebarSessionPool(
    () => new ObsidianSidebarSessionCache({ renderSurface: () => null }),
  );
  if (pluginScope) {
    Effect.runSync(
      Scope.addFinalizer(
        pluginScope,
        Effect.sync(() => sessions.dispose()),
      ),
    );
  }
  return sessions;
}

describe("Obsidian pane close vs plugin unload and resource ownership", () => {
  it("cancels a closing sidebar pane without aborting shared runtime init or clobbering another open pane", async () => {
    const { runtime, disposeContext, cleanup, ready } = await setupRuntime();
    const pluginScope = Scope.makeUnsafe();
    const sessions = createSessions(pluginScope);
    const paneA = new MemexSidebarView(
      {} as WorkspaceLeaf,
      runtime,
      sessions,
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
      sessions,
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
    expect(disposeContext).toHaveBeenCalledTimes(0);

    ready();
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

    // The closed pane keeps its page, hidden, until plugin unload.
    expect(overlays[1].isConnected).toBe(true);
    expect(overlays[1].style.visibility).toBe("hidden");
    await Effect.runPromise(Scope.close(pluginScope, Exit.void));
    expect(overlay?.isConnected).toBe(false);
    expect(overlays[1].isConnected).toBe(false);
    expect(disposeContext).toHaveBeenCalledTimes(0);
    expect(cleanup).toHaveBeenCalledTimes(0);

    // Plugin unload also disposes the shared runtime.
    await runtime.dispose();
    expect(
      document.querySelector('[data-memex-obsidian-sidebar-overlay="true"]'),
    ).toBeNull();
    expect(disposeContext).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledTimes(1);

    paneA.contentEl.remove();
    paneB.contentEl.remove();
  });

  it("removes an open pane at once when the plugin scope closes during an accepted write", async () => {
    const { runtime, ready } = await setupRuntime();
    ready();
    const pluginScope = new ObsidianResourceScope();
    const scope = pluginScope.open();
    const pane = new MemexSidebarView(
      {} as WorkspaceLeaf,
      runtime,
      createSessions(scope),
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
    const { runtime, disposeContext, cleanup, ready } = await setupRuntime();

    const pendingContext = runtime.ensureContext().catch(() => "interrupted");
    await runtime.dispose();

    // Late resolution after dispose must immediately release the context.
    ready();
    await pendingContext;
    await vi.waitFor(() => {
      expect(disposeContext).toHaveBeenCalledTimes(1);
      expect(cleanup).toHaveBeenCalledTimes(1);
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
    const { runtime, disposeContext, cleanup, ready } = await setupRuntime();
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

    ready();
    await Promise.all([loadA, loadB]);

    // Stale mount of childA was suppressed; childB mounted cleanly.
    expect(containerA.childElementCount).toBe(0);
    expect(
      containerB.querySelector(".memex-obsidian-result-card-shadow-host"),
    ).not.toBeNull();
    expect(disposeContext).toHaveBeenCalledTimes(0);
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
});
