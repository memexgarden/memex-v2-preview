// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { setupBrowserPdfViewerToolbarProbe } from "./toolbar-probe";

function startProbe() {
  return setupBrowserPdfViewerToolbarProbe({
    logger: new MemoryLoggerService(),
    observerTimeoutMs: 500,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = "<pdf-viewer></pdf-viewer>";
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
});

it.each(["document", "shadow"])(
  "stops scanning on reinjection in the %s",
  (kind) => {
    const viewer = document.querySelector("pdf-viewer")!;
    const root =
      kind === "shadow" ? viewer.attachShadow({ mode: "open" }) : viewer;
    root.innerHTML = '<div id="toolbar"><div id="end"></div></div>';
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    startProbe().dispose();
    const button = root.querySelector("button");
    expect(button).toBeTruthy();
    disconnect.mockClear();
    const probe = startProbe();
    expect(root.querySelectorAll("button")).toHaveLength(1);
    expect(root.querySelector("button")).toBe(button);
    expect(vi.getTimerCount()).toBe(0);
    expect(disconnect).toHaveBeenCalledTimes(kind === "shadow" ? 2 : 1);
    probe.dispose();
  },
);

it.each(["replacement", "timeout", "pagehide"])(
  "ignores queued scans after %s",
  (reason) => {
    const intervals = vi.spyOn(globalThis, "setInterval");
    const probe = startProbe();
    const scan = intervals.mock.calls[0]![0];
    if (reason === "timeout") {
      vi.advanceTimersByTime(500);
    } else if (reason === "pagehide") {
      window.dispatchEvent(new PageTransitionEvent("pagehide"));
    } else {
      probe.dispose();
    }
    expect(vi.getTimerCount()).toBe(0);
    document.body.innerHTML = '<div id="toolbar"><div id="end"></div></div>';
    if (typeof scan === "function") scan();
    expect(document.querySelector("button")).toBeNull();
  },
);

it("keeps a pending probe usable across a back-forward cache restore", () => {
  startProbe();
  window.dispatchEvent(
    new PageTransitionEvent("pagehide", { persisted: true }),
  );
  window.dispatchEvent(
    new PageTransitionEvent("pageshow", { persisted: true }),
  );
  document.body.innerHTML = '<div id="toolbar"><div id="end"></div></div>';
  vi.advanceTimersByTime(250);
  expect(document.querySelectorAll("button")).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});
